package app

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/binary"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/mux"
)

/*
A fake Docker daemon shared by every docker_*_test.go file.

The real Engine API is a unix socket serving JSON, so a stub http.Server on a
real unix listener exercises the whole client -- URL building, method, query
string, status handling -- rather than a mocked http.RoundTripper that would
only prove the test author's idea of the API matches the code's idea of it.
*/

type fakeDocker struct {
	mu         sync.Mutex
	containers map[string]*fakeContainer // by full id
	images     map[string]fakeImage      // by ref and by id
	calls      []string                  // "POST /containers/abc/stop", in order
	failCreate bool
	// onCreate runs as a create arrives, before it is answered.
	onCreate  func()
	failStart map[string]bool // by container name
	// goneOnFailedStart removes the new container as its start fails, the
	// way a Remove from another tab in that moment would.
	goneOnFailedStart bool
	socket            string
	// slow holds a pull stream and a stop open this long, as a real daemon
	// does while it downloads layers or waits out a stop timeout.
	slow time.Duration
	// dropPull cuts the pull stream off halfway, the way a daemon that dies
	// or a connection that breaks does: an error that is not the API's.
	dropPull bool
	// networks is what GET /networks lists, name -> driver; failNetworks makes
	// that call fail the way an old or locked-down daemon might.
	networks     map[string]string
	failNetworks bool
	// failList is how many GET /containers/json calls fail before one answers.
	failList int
	seq      int // creates so far, for unique ids
	// events is what GET /events streams, one JSON object per line, before
	// the stream is held open until the client lets go.
	events []map[string]any
	// df is what GET /system/df answers; pruned and reclaimed are what the
	// prune endpoints report.
	df        map[string]any
	reclaimed int64
	// lastCreate is the body of the last /containers/create, as sent.
	lastCreate map[string]any
	// minAPI is what GET /version gives as MinAPIVersion ("" answers 404, as
	// an old daemon might); versions records the prefix each request used.
	minAPI   string
	versions map[string]int
	// hostName is what GET /info reports as Name: the machine's own name.
	hostName string
	// Compose helpers: every create body as sent, the exit codes the next
	// waits answer (then helperExit), the lines a helper's log holds, a start
	// or wait that fails, a wait that never ends, and each removal.
	createBodies    []map[string]any
	helperExit      int
	helperExitSeq   []int
	helperLogs      []string
	failStartHelper bool
	failWait        bool
	holdWait        bool
	removed         []fakeRemoval
}

type fakeRemoval struct {
	ID    string
	Force bool
}

type fakeContainer struct {
	ID, Name, Image, ImageID, State, Status string
	Created                                 int64
	Labels                                  map[string]string
	Ports                                   []map[string]any
	Env                                     []string
	Mounts                                  []map[string]any
	Networks                                map[string]map[string]any
	RestartPolicy                           string
	NetworkMode                             string
	Logs                                    []string
	ErrLogs                                 []string // stderr, after Logs
	Tty                                     bool     // logs arrive raw, with no frame headers
	LogsFail                                bool     // as a logging driver "none" answers
	// FollowLate is one more stdout line a follow request gets FollowDelay
	// after the rest, the way a live container keeps writing.
	FollowLate   string
	FollowDelay  time.Duration
	Health       map[string]any // State.Health as inspect reports it
	RestartCount int            // RestartCount as inspect reports it
	ExitCode     int            // State.ExitCode as inspect reports it
	StartPeriod  int64          // Config.Healthcheck.StartPeriod, ns
	Healthcheck  []string       // Config.Healthcheck.Test
	// ConfigExtra joins inspect's Config: Cmd, Entrypoint and the like, as the
	// daemon reports them after folding the image's defaults in.
	ConfigExtra map[string]any
	AutoRemove  bool // HostConfig.AutoRemove: --rm
	created     bool // set once /containers/create has made it
}

type fakeImage struct {
	ID          string
	RepoDigests []string
	Labels      map[string]string
	Config      map[string]any // the rest of the image's Config: Env, Cmd, ...
}

// startFakeDocker starts the daemon on a short-path unix socket -- not
// t.TempDir(): a unix socket path is capped around 104 bytes on macOS, and the
// per-test temp directory alone is longer than that. See
// system_docker_test.go's TestDockerClientReachesUnixSocket for the same fix.
func startFakeDocker(t *testing.T) *fakeDocker {
	t.Helper()
	dir, err := os.MkdirTemp("", "nd")
	if err != nil {
		t.Fatalf("temp dir: %v", err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	socket := filepath.Join(dir, "d.sock")

	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Skipf("unix sockets unavailable here: %v", err)
	}

	f := newFakeDockerOn(t, listener, nil)
	f.socket = socket
	t.Setenv("NEXTDASH_DOCKER_SOCKET", socket)
	t.Cleanup(waitForDockerDiskRefresh)
	return f
}

// newFakeDockerOn serves a fake daemon on any listener, with TLS when a config
// is given. The caller decides whether the env socket points at it.
func newFakeDockerOn(t *testing.T, listener net.Listener, tlsCfg *tls.Config) *fakeDocker {
	t.Helper()
	f := &fakeDocker{
		containers: map[string]*fakeContainer{},
		images:     map[string]fakeImage{},
		failStart:  map[string]bool{},
	}
	server := &httptest.Server{
		Listener: listener,
		Config:   &http.Server{Handler: http.HandlerFunc(f.handle)},
		TLS:      tlsCfg,
	}
	if tlsCfg != nil {
		server.StartTLS()
	} else {
		server.Start()
	}
	t.Cleanup(server.Close)
	return f
}

// startFakeDockerTCP serves the daemon on 127.0.0.1 and returns "host:port".
// It leaves NEXTDASH_DOCKER_SOCKET alone: this is a remote host.
func startFakeDockerTCP(t *testing.T) (*fakeDocker, string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Skipf("tcp unavailable here: %v", err)
	}
	return newFakeDockerOn(t, listener, nil), listener.Addr().String()
}

// dockerTestPKI is a CA with a server certificate for 127.0.0.1 and a client
// certificate, all PEM, made fresh for a test.
type dockerTestPKI struct{ CA, Cert, Key, ServerCert, ServerKey string }

func newDockerTestPKI(t *testing.T) dockerTestPKI {
	t.Helper()
	caKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	caTpl := &x509.Certificate{
		SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "test ca"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign,
	}
	caDER, err := x509.CreateCertificate(rand.Reader, caTpl, caTpl, &caKey.PublicKey, caKey)
	if err != nil {
		t.Fatalf("ca: %v", err)
	}
	caCert, _ := x509.ParseCertificate(caDER)
	leaf := func(serial int64, usage x509.ExtKeyUsage) (string, string) {
		k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		tpl := &x509.Certificate{
			SerialNumber: big.NewInt(serial), Subject: pkix.Name{CommonName: "leaf"},
			NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
			KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{usage},
			IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
		}
		der, err := x509.CreateCertificate(rand.Reader, tpl, caCert, &k.PublicKey, caKey)
		if err != nil {
			t.Fatalf("leaf: %v", err)
		}
		kd, _ := x509.MarshalECPrivateKey(k)
		return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})),
			string(pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: kd}))
	}
	var p dockerTestPKI
	p.CA = string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: caDER}))
	p.ServerCert, p.ServerKey = leaf(2, x509.ExtKeyUsageServerAuth)
	p.Cert, p.Key = leaf(3, x509.ExtKeyUsageClientAuth)
	return p
}

// startFakeDockerTLS serves the daemon over TLS, as a daemon with --tlsverify
// does when requireClientCert is set.
func startFakeDockerTLS(t *testing.T, requireClientCert bool) (*fakeDocker, string, dockerTestPKI) {
	t.Helper()
	pki := newDockerTestPKI(t)
	pair, err := tls.X509KeyPair([]byte(pki.ServerCert), []byte(pki.ServerKey))
	if err != nil {
		t.Fatalf("server pair: %v", err)
	}
	cfg := &tls.Config{Certificates: []tls.Certificate{pair}}
	if requireClientCert {
		pool := x509.NewCertPool()
		pool.AppendCertsFromPEM([]byte(pki.CA))
		cfg.ClientCAs = pool
		cfg.ClientAuth = tls.RequireAndVerifyClientCert
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Skipf("tcp unavailable here: %v", err)
	}
	return newFakeDockerOn(t, listener, cfg), listener.Addr().String(), pki
}

func (f *fakeDocker) add(c fakeContainer) {
	f.mu.Lock()
	defer f.mu.Unlock()
	// A container added by a test is the original; only /containers/create
	// marks one as new, so failStart can fail the replacement and not the
	// container a rollback restarts.
	cp := c
	cp.created = false
	f.containers[cp.ID] = &cp
}

func (f *fakeDocker) called(prefix string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, c := range f.calls {
		if strings.HasPrefix(c, prefix) {
			return true
		}
	}
	return false
}

func (f *fakeDocker) record(method, path string) {
	f.calls = append(f.calls, method+" "+path)
}

// resolve finds a container by full id, a unique id prefix of at least 12
// characters, or an exact name.
func (f *fakeDocker) resolve(idOrName string) *fakeContainer {
	if c, ok := f.containers[idOrName]; ok {
		return c
	}
	if len(idOrName) >= 12 {
		var match *fakeContainer
		for id, c := range f.containers {
			if strings.HasPrefix(id, idOrName) {
				if match != nil {
					return nil // ambiguous prefix
				}
				match = c
			}
		}
		if match != nil {
			return match
		}
	}
	for _, c := range f.containers {
		if c.Name == idOrName {
			return c
		}
	}
	return nil
}

func writeJSONFake(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

var fakeVersionPrefix = regexp.MustCompile(`^/v[0-9]+\.[0-9]+`)

func (f *fakeDocker) handle(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()

	// Every request the client sends is versioned ("/v1.41/..."); route on
	// what follows that prefix, the way the plan's table names paths.
	path := r.URL.Path
	if m := fakeVersionPrefix.FindString(path); m != "" {
		path = strings.TrimPrefix(path, m)
		if f.versions == nil {
			f.versions = map[string]int{}
		}
		f.versions[m]++
		if f.minAPI != "" && m != "/v"+f.minAPI {
			writeJSONFake(w, http.StatusBadRequest, map[string]string{"message": "client version " + strings.TrimPrefix(m, "/v") + " is too old"})
			return
		}
	} else if path == "/version" {
		if f.minAPI == "" {
			writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "page not found"})
			return
		}
		writeJSONFake(w, http.StatusOK, map[string]string{"MinAPIVersion": f.minAPI, "ApiVersion": "1.51"})
		return
	}

	switch {
	case r.Method == "GET" && path == "/_ping":
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("OK"))
		return

	case r.Method == "GET" && path == "/info":
		writeJSONFake(w, http.StatusOK, map[string]any{"Name": f.hostName, "Containers": len(f.containers)})
		return

	case r.Method == "GET" && path == "/containers/json":
		if f.failList > 0 {
			f.failList--
			writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "busy"})
			return
		}
		f.handleList(w)
		return

	case r.Method == "GET" && path == "/networks":
		if f.failNetworks {
			writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "no"})
			return
		}
		nets := make([]map[string]any, 0, len(f.networks))
		for name, driver := range f.networks {
			nets = append(nets, map[string]any{"Name": name, "Driver": driver})
		}
		writeJSONFake(w, http.StatusOK, nets)
		return

	case r.Method == "GET" && strings.HasPrefix(path, "/containers/") && strings.HasSuffix(path, "/json"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/containers/"), "/json")
		f.handleInspect(w, id)
		return

	case r.Method == "GET" && path == "/images/json":
		tags := map[string][]string{}
		for ref, img := range f.images {
			if !strings.Contains(ref, "@") && !strings.HasPrefix(ref, "sha256:") {
				tags[img.ID] = append(tags[img.ID], ref)
			}
		}
		out := []map[string]any{}
		for id, refs := range tags {
			out = append(out, map[string]any{"Id": id, "RepoTags": refs})
		}
		writeJSONFake(w, http.StatusOK, out)
		return

	case r.Method == "GET" && strings.HasPrefix(path, "/images/") && strings.HasSuffix(path, "/json"):
		ref := strings.TrimSuffix(strings.TrimPrefix(path, "/images/"), "/json")
		f.handleImageInspect(w, ref)
		return

	case r.Method == "POST" && strings.HasPrefix(path, "/containers/") &&
		(strings.HasSuffix(path, "/start") || strings.HasSuffix(path, "/stop") ||
			strings.HasSuffix(path, "/restart") || strings.HasSuffix(path, "/pause") ||
			strings.HasSuffix(path, "/unpause")):
		f.handleAction(w, path)
		return

	case r.Method == "POST" && strings.HasPrefix(path, "/containers/") && strings.HasSuffix(path, "/rename"):
		f.handleRename(w, r, path)
		return

	case r.Method == "DELETE" && strings.HasPrefix(path, "/containers/"):
		f.handleRemove(w, r, path)
		return

	case r.Method == "POST" && strings.HasPrefix(path, "/containers/") && strings.HasSuffix(path, "/wait"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/containers/"), "/wait")
		f.record("POST", "/containers/"+id+"/wait")
		if f.failWait {
			writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "boom"})
			return
		}
		if f.holdWait {
			f.mu.Unlock()
			<-r.Context().Done()
			f.mu.Lock()
			return
		}
		code := f.helperExit
		if len(f.helperExitSeq) > 0 {
			code, f.helperExitSeq = f.helperExitSeq[0], f.helperExitSeq[1:]
		}
		writeJSONFake(w, http.StatusOK, map[string]int{"StatusCode": code})
		return

	case r.Method == "POST" && path == "/containers/create":
		f.handleCreate(w, r)
		return

	case r.Method == "POST" && strings.HasPrefix(path, "/networks/") && strings.HasSuffix(path, "/connect"):
		f.record("POST", path)
		var body struct {
			Container      string         `json:"Container"`
			EndpointConfig map[string]any `json:"EndpointConfig"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if c := f.resolve(body.Container); c != nil {
			if c.Networks == nil {
				c.Networks = map[string]map[string]any{}
			}
			c.Networks[strings.TrimSuffix(strings.TrimPrefix(path, "/networks/"), "/connect")] = body.EndpointConfig
		}
		w.WriteHeader(http.StatusOK)
		return

	case r.Method == "GET" && path == "/system/df":
		f.record("GET", "/system/df")
		writeJSONFake(w, http.StatusOK, f.df)
		return

	case r.Method == "POST" && (path == "/images/prune" || path == "/build/prune"):
		f.record("POST", path+"?"+r.URL.RawQuery)
		key := "ImagesDeleted"
		if path == "/build/prune" {
			key = "CachesDeleted"
		}
		writeJSONFake(w, http.StatusOK, map[string]any{key: []any{map[string]string{"Deleted": "sha256:gone"}}, "SpaceReclaimed": f.reclaimed})
		return

	case r.Method == "DELETE" && strings.HasPrefix(path, "/volumes/"):
		f.record("DELETE", path)
		w.WriteHeader(http.StatusNoContent)
		return

	case r.Method == "GET" && path == "/events":
		f.record("GET", "/events")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		for _, ev := range f.events {
			_ = json.NewEncoder(w).Encode(ev)
		}
		if fl, ok := w.(http.Flusher); ok {
			fl.Flush()
		}
		// Held open like the daemon's stream, without holding every other
		// request up behind it.
		f.mu.Unlock()
		<-r.Context().Done()
		f.mu.Lock()
		return

	case r.Method == "POST" && strings.HasPrefix(path, "/images/") && strings.HasSuffix(path, "/tag"):
		f.handleTag(w, r, strings.TrimSuffix(strings.TrimPrefix(path, "/images/"), "/tag"))
		return

	case r.Method == "POST" && path == "/images/create":
		f.handlePull(w, r)
		return

	case r.Method == "GET" && strings.HasPrefix(path, "/containers/") && strings.HasSuffix(path, "/stats"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/containers/"), "/stats")
		// With the query, so a test can tell a one-shot read from a full one.
		f.record("GET", "/containers/"+id+"/stats?"+r.URL.RawQuery)
		f.handleStats(w, id)
		return

	case r.Method == "GET" && strings.HasPrefix(path, "/containers/") && strings.HasSuffix(path, "/logs"):
		id := strings.TrimSuffix(strings.TrimPrefix(path, "/containers/"), "/logs")
		f.handleLogs(w, r, id)
		return
	}

	http.NotFound(w, r)
}

func (f *fakeDocker) handleList(w http.ResponseWriter) {
	out := make([]map[string]any, 0, len(f.containers))
	for _, c := range f.containers {
		// As the daemon does: once the tag points at another image than the
		// one the container runs, the list names that image by its id.
		image := c.Image
		if img, ok := f.images[c.Image]; ok && c.ImageID != "" && img.ID != c.ImageID {
			image = c.ImageID
		}
		out = append(out, map[string]any{
			"Id": c.ID, "Names": []string{"/" + c.Name}, "Image": image, "ImageID": c.ImageID,
			"State": c.State, "Status": c.Status, "Created": c.Created, "Labels": c.Labels,
			"Ports": c.Ports, "HostConfig": map[string]any{"NetworkMode": c.NetworkMode},
			"NetworkSettings": map[string]any{"Networks": c.Networks}, "Mounts": c.Mounts,
		})
	}
	writeJSONFake(w, http.StatusOK, out)
}

func (f *fakeDocker) handleInspect(w http.ResponseWriter, id string) {
	c := f.resolve(id)
	if c == nil {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such container"})
		return
	}
	health := c.Health
	// Unlike the list endpoint, the real Engine API's container inspect
	// reports Created as an RFC3339 string rather than a unix timestamp.
	created := time.Unix(c.Created, 0).UTC().Format(time.RFC3339Nano)
	writeJSONFake(w, http.StatusOK, map[string]any{
		"Id": c.ID, "Name": "/" + c.Name, "Image": c.ImageID, "Created": created, "RestartCount": c.RestartCount,
		"State": map[string]any{
			"ExitCode": c.ExitCode,
			"Status":   c.State, "Paused": c.State == "paused",
			// As the Engine reports it: a paused or restarting container is running.
			"Running":   c.State == "running" || c.State == "paused" || c.State == "restarting",
			"StartedAt": "2024-01-01T00:00:00Z", "Health": health,
		},
		"Config": fakeInspectConfig(c),
		"HostConfig": map[string]any{
			"RestartPolicy": map[string]any{"Name": c.RestartPolicy}, "Binds": []string{},
			"NetworkMode": c.NetworkMode, "AutoRemove": c.AutoRemove,
		},
		"Mounts": c.Mounts,
		"NetworkSettings": map[string]any{
			"Networks": c.Networks,
		},
	})
}

// handleImageInspect looks the ref up as-is: net/http already percent-decodes
// r.URL.Path, so a ref containing "/" or ":" (url.PathEscape'd by the client)
// arrives here exactly as the caller wrote it.
func (f *fakeDocker) handleImageInspect(w http.ResponseWriter, ref string) {
	img, ok := f.images[ref]
	if !ok {
		// The daemon answers to an image id as well as to a reference.
		for _, candidate := range f.images {
			if candidate.ID == ref {
				img, ok = candidate, true
				break
			}
		}
	}
	if !ok {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such image"})
		return
	}
	config := map[string]any{"Labels": img.Labels}
	for k, v := range img.Config {
		config[k] = v
	}
	writeJSONFake(w, http.StatusOK, map[string]any{"Id": img.ID, "RepoDigests": img.RepoDigests, "Config": config})
}

func fakeInspectConfig(c *fakeContainer) map[string]any {
	config := map[string]any{"Image": c.Image, "Env": c.Env, "Labels": c.Labels, "Tty": c.Tty,
		"Healthcheck": map[string]any{"Test": c.Healthcheck}}
	if c.StartPeriod != 0 {
		config["Healthcheck"].(map[string]any)["StartPeriod"] = c.StartPeriod
	}
	for k, v := range c.ConfigExtra {
		config[k] = v
	}
	return config
}

// handleTag points repo:tag at an image named by reference or id.
func (f *fakeDocker) handleTag(w http.ResponseWriter, r *http.Request, ref string) {
	f.record("POST", "/images/"+ref+"/tag?"+r.URL.RawQuery)
	img, ok := f.images[ref]
	if !ok {
		for _, candidate := range f.images {
			if candidate.ID == ref {
				img, ok = candidate, true
				break
			}
		}
	}
	if !ok {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such image"})
		return
	}
	f.images[r.URL.Query().Get("repo")+":"+r.URL.Query().Get("tag")] = img
	w.WriteHeader(http.StatusCreated)
}

func (f *fakeDocker) handleAction(w http.ResponseWriter, path string) {
	rest := strings.TrimPrefix(path, "/containers/")
	slash := strings.LastIndex(rest, "/")
	id, action := rest[:slash], rest[slash+1:]
	c := f.resolve(id)
	if c == nil {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such container"})
		return
	}
	f.record("POST", "/containers/"+c.ID+"/"+action)
	if action == "stop" && f.slow > 0 {
		time.Sleep(f.slow)
	}
	if action == "start" && c.Labels[dockerHelperLabel] != "" && f.failStartHelper {
		writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "boom"})
		return
	}
	if action == "start" && f.failStart[c.Name] && c.created {
		if f.goneOnFailedStart {
			delete(f.containers, c.ID)
		}
		writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "boom"})
		return
	}
	switch action {
	case "start":
		c.State = "running"
	case "stop":
		c.State = "exited"
	case "restart":
		c.State = "running"
	case "pause":
		c.State = "paused"
	case "unpause":
		c.State = "running"
	}
	w.WriteHeader(http.StatusNoContent)
}

func (f *fakeDocker) handleRename(w http.ResponseWriter, r *http.Request, path string) {
	rest := strings.TrimPrefix(path, "/containers/")
	id := strings.TrimSuffix(rest, "/rename")
	c := f.resolve(id)
	if c == nil {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such container"})
		return
	}
	f.record("POST", path)
	if name := r.URL.Query().Get("name"); name != "" {
		c.Name = name
	}
	w.WriteHeader(http.StatusNoContent)
}

func (f *fakeDocker) handleRemove(w http.ResponseWriter, r *http.Request, path string) {
	id := strings.TrimPrefix(path, "/containers/")
	c := f.resolve(id)
	if c == nil {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such container"})
		return
	}
	f.removed = append(f.removed, fakeRemoval{ID: c.ID, Force: r.URL.Query().Get("force") == "true"})
	f.record("DELETE", "/containers/"+c.ID+"?v="+r.URL.Query().Get("v"))
	delete(f.containers, c.ID)
	w.WriteHeader(http.StatusNoContent)
}

func (f *fakeDocker) handleCreate(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Query().Get("name")
	f.record("POST", "/containers/create?name="+name)
	if f.onCreate != nil {
		f.onCreate()
	}
	if f.failCreate {
		writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "boom"})
		return
	}
	// The daemon refuses a name that is taken, which is why recreate has to
	// rename the old container out of the way first.
	for _, c := range f.containers {
		if c.Name == name {
			writeJSONFake(w, http.StatusConflict, map[string]string{"message": "name in use"})
			return
		}
	}
	var body struct {
		Image      string            `json:"Image"`
		Env        []string          `json:"Env"`
		Labels     map[string]string `json:"Labels"`
		HostConfig struct {
			NetworkMode   string `json:"NetworkMode"`
			RestartPolicy struct {
				Name string `json:"Name"`
			} `json:"RestartPolicy"`
		} `json:"HostConfig"`
		NetworkingConfig struct {
			EndpointsConfig map[string]map[string]any `json:"EndpointsConfig"`
		} `json:"NetworkingConfig"`
	}
	raw, _ := io.ReadAll(r.Body)
	_ = json.Unmarshal(raw, &body)
	f.lastCreate = map[string]any{}
	_ = json.Unmarshal(raw, &f.lastCreate)
	f.createBodies = append(f.createBodies, f.lastCreate)
	// Unique per create: a second recreate under the same name (an update,
	// then its rollback) must not reuse the first one's id.
	f.seq++
	base := fmt.Sprintf("%s%d", name, f.seq)
	id := base + strings.Repeat("0", max(0, 64-len(base)))
	if len(id) > 64 {
		id = id[:64]
	}
	networks := map[string]map[string]any{}
	for net, cfg := range body.NetworkingConfig.EndpointsConfig {
		networks[net] = cfg
	}
	f.containers[id] = &fakeContainer{
		ID: id, Name: name, Image: body.Image, ImageID: f.images[body.Image].ID, State: "created",
		Env: body.Env, Labels: body.Labels, RestartPolicy: body.HostConfig.RestartPolicy.Name,
		NetworkMode: body.HostConfig.NetworkMode, Networks: networks, created: true,
	}
	if body.Labels[dockerHelperLabel] != "" {
		f.containers[id].Logs = f.helperLogs
	}
	writeJSONFake(w, http.StatusCreated, map[string]string{"Id": id})
}

func (f *fakeDocker) handlePull(w http.ResponseWriter, r *http.Request) {
	repo := r.URL.Query().Get("fromImage")
	tag := r.URL.Query().Get("tag")
	ref := repo
	if tag != "" {
		ref = repo + ":" + tag
	}
	f.record("POST", "/images/create?fromImage="+repo+"&tag="+tag)
	if next, ok := f.images[ref+"@new"]; ok {
		// The image the tag leaves behind stays, untagged, as a real daemon
		// keeps it until something prunes it: findable by id only.
		if old, had := f.images[ref]; had && old.ID != next.ID {
			f.images["<none>@"+old.ID] = old
		}
		f.images[ref] = next
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	if f.dropPull {
		_, _ = w.Write([]byte("{\"status\":\"Pulling\"}\n"))
		w.(http.Flusher).Flush()
		if conn, _, err := w.(http.Hijacker).Hijack(); err == nil {
			conn.Close()
		}
		return
	}
	_, _ = w.Write([]byte("{\"status\":\"Pulling\"}\n"))
	if f.slow > 0 {
		w.(http.Flusher).Flush()
		time.Sleep(f.slow)
	}
	_, _ = w.Write([]byte("{\"status\":\"Done\"}\n"))
}

func (f *fakeDocker) handleStats(w http.ResponseWriter, id string) {
	c := f.resolve(id)
	if c == nil {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such container"})
		return
	}
	writeJSONFake(w, http.StatusOK, map[string]any{
		"cpu_stats": map[string]any{
			"cpu_usage":        map[string]any{"total_usage": 200},
			"system_cpu_usage": 2000,
			"online_cpus":      2,
		},
		"precpu_stats": map[string]any{
			"cpu_usage":        map[string]any{"total_usage": 100},
			"system_cpu_usage": 1000,
		},
		"memory_stats": map[string]any{
			"usage": 104857600,
			"limit": 1073741824,
			"stats": map[string]any{"inactive_file": 4857600},
		},
	})
}

func (f *fakeDocker) handleLogs(w http.ResponseWriter, r *http.Request, id string) {
	c := f.resolve(id)
	if c == nil {
		writeJSONFake(w, http.StatusNotFound, map[string]string{"message": "no such container"})
		return
	}
	if c.LogsFail {
		writeJSONFake(w, http.StatusInternalServerError, map[string]string{"message": "configured logging driver does not support reading"})
		return
	}
	// Recorded with the query string so a test can confirm the client clamped
	// tail before the request ever left the process.
	f.record("GET", "/containers/"+c.ID+"/logs?"+r.URL.RawQuery)
	w.WriteHeader(http.StatusOK)
	stamps := r.URL.Query().Get("timestamps") == "1"
	n := 0
	write := func(stream byte, line string) {
		full := line + "\n"
		if stamps {
			full = fmt.Sprintf("2026-09-29T10:00:%02d.000000000Z %s", n, full)
		}
		n++
		if !c.Tty {
			header := make([]byte, 8)
			header[0] = stream
			binary.BigEndian.PutUint32(header[4:], uint32(len(full)))
			_, _ = w.Write(header)
		}
		_, _ = w.Write([]byte(full))
	}
	for _, line := range c.Logs {
		write(1, line)
	}
	for _, line := range c.ErrLogs {
		write(2, line)
	}
	if r.URL.Query().Get("follow") == "1" && c.FollowLate != "" {
		if fl, ok := w.(http.Flusher); ok {
			fl.Flush()
		}
		select {
		case <-time.After(c.FollowDelay):
			write(1, c.FollowLate)
		case <-r.Context().Done():
		}
	}
}

// newDockerTestRouter registers exactly the /api/docker routes main.go
// registers, on a real mux.Router so mux.Vars(r) resolves {id} and {name} the
// way production requests see them. Keep this list and main.go's in sync --
// every task that adds a route adds it here too.
func newDockerTestRouter(h *Handlers) http.Handler {
	r := mux.NewRouter()
	r.HandleFunc("/api/docker/status", h.DockerStatusHandler).Methods("GET")
	r.HandleFunc("/api/docker/hosts", h.DockerHostsListHandler).Methods("GET")
	r.HandleFunc("/api/docker/hosts", h.DockerHostAddHandler).Methods("POST")
	r.HandleFunc("/api/docker/hosts/test", h.DockerHostTestHandler).Methods("POST")
	r.HandleFunc("/api/docker/hosts/{id}", h.DockerHostUpdateHandler).Methods("PUT")
	r.HandleFunc("/api/docker/hosts/{id}", h.DockerHostRemoveHandler).Methods("DELETE")
	r.HandleFunc("/api/docker/containers", h.DockerContainersHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}", h.DockerContainerDetailHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/env/{name}", h.DockerContainerEnvHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/stats", h.DockerContainerStatsHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/logs", h.DockerContainerLogsHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/logs/stream", h.DockerContainerLogStreamHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/health", h.DockerContainerHealthHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/timeline", h.DockerContainerTimelineHandler).Methods("GET")
	r.HandleFunc("/api/docker/history", h.DockerHistoryHandler).Methods("GET")
	r.HandleFunc("/api/docker/containers/{id}/changelog", h.DockerChangelogHandler).Methods("GET")
	r.HandleFunc("/api/docker/updates", h.DockerUpdatesHandler).Methods("GET")
	r.HandleFunc("/api/docker/github-token", h.DockerGitHubTokenHandler).Methods("GET", "PUT", "DELETE")
	r.HandleFunc("/api/docker/updates/check", h.DockerUpdatesCheckHandler).Methods("POST")
	r.HandleFunc("/api/docker/updates/choice", h.DockerUpdateChoiceHandler).Methods("POST")
	r.HandleFunc("/api/docker/disk", h.DockerDiskHandler).Methods("GET")
	r.HandleFunc("/api/docker/prune/{kind}", h.DockerPruneHandler).Methods("POST")
	r.HandleFunc("/api/docker/binds/measure", h.DockerBindMeasureHandler).Methods("POST")
	r.HandleFunc("/api/docker/volumes/{name}", h.DockerVolumeRemoveHandler).Methods("DELETE")
	r.HandleFunc("/api/docker/containers/{id}/{action}", h.DockerActionHandler).Methods("POST")
	r.HandleFunc("/api/docker/interrupted", h.DockerInterruptedHandler).Methods("GET")
	r.HandleFunc("/api/docker/interrupted/{action}", h.DockerInterruptedActionHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/files", h.DockerComposeFilesHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/files/value", h.DockerComposeValueHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/files/raw", h.DockerComposeRawHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/files", h.DockerComposeSaveHandler).Methods("PUT")
	r.HandleFunc("/api/docker/compose/{project}/backups", h.DockerComposeBackupsHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/backups/{stamp}/raw", h.DockerComposeBackupRawHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/backups/{stamp}/restore", h.DockerComposeRestoreHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/check", h.DockerComposeCheckHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/logs/stream", h.DockerComposeLogStreamHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/summary", h.DockerComposeSummaryHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/watches", h.DockerComposeWatchesHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/watch", h.DockerComposeWatchHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/watch/restore", h.DockerComposeWatchRestoreHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/watch/dismiss", h.DockerComposeWatchDismissHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/backups/{stamp}/diff", h.DockerComposeBackupDiffHandler).Methods("GET")
	r.HandleFunc("/api/docker/compose/{project}/preview", h.DockerComposePreviewHandler).Methods("POST")
	r.HandleFunc("/api/docker/compose/{project}/{action}", h.DockerComposeRunHandler).Methods("POST")
	return r
}
