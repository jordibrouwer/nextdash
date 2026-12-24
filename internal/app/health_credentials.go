package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

/*
The secrets a health check needs, kept out of the bookmarks file.

A self-hosted service behind an API key answers 401 to an anonymous request, so
monitoring one means sending a credential with the check. That credential has to
live somewhere, and the obvious place -- a field on the bookmark -- is the wrong
one: bookmarks-N.json is in the backup allowlist and in every export, so a key
for Sonarr would travel in a ZIP to a NAS, to a laptop, into a Downloads folder.

So this follows sources.json rather than the bookmark: one file in the data
directory, 0600, deliberately NOT in the backup allowlist, never handed back to
a browser. The bookmark keeps only an id pointing here, which is meaningless on
its own -- a restored install has the monitoring settings and has to be told the
key again, which is the same trade sources.json makes for its tokens.

Kept separate from sources.json rather than folded into it: a source is a place
bookmarks come from, and one of these is a way to reach a bookmark that already
exists. Sharing a file would mean one schema answering to two unrelated
lifecycles.
*/

const (
	// healthCredentialMaxHeaders bounds one entry. A check that needs more than
	// this is not a health check.
	healthCredentialMaxHeaders = 8
	// healthCredentialMaxValueLen bounds a header value. Tokens are long; a
	// kilobyte is past every real one and short of anything worth storing here.
	healthCredentialMaxValueLen = 1024
	healthCredentialMaxNameLen  = 128
)

/*
HealthCredential is what to send with a check, for one service.

Named and reusable rather than per bookmark: someone monitoring five Sonarr
endpoints has one API key, and pasting it five times means changing it five
times when it rotates.
*/
type HealthCredential struct {
	// Label is what the reader sees in the bookmark form.
	Label string `json:"label"`
	// Headers are sent verbatim with the check.
	Headers map[string]string `json:"headers,omitempty"`
	// BasicUser and BasicPassword become an Authorization header. Kept as two
	// fields because that is how the reader thinks of them, and because
	// building the header here means never asking anyone to base64 by hand.
	BasicUser     string `json:"basicUser,omitempty"`
	BasicPassword string `json:"basicPassword,omitempty"`
	// Query carries the services that take their key in the address and offer
	// no header form at all -- SABnzbd, Tautulli, Pi-hole v5. The alternative
	// was the key living in the widget's own url, and a url is stored in
	// bookmarks-N.json, which is in the backup allowlist and in every export.
	// Kept here, the address holds a placeholder and the secret travels no
	// further than this file.
	Query map[string]string `json:"query,omitempty"`
	/*
	 * Session is for services that hand out a cookie rather than take a key.
	 *
	 * qBittorrent is the one this was written for: there is no API key at all,
	 * only a username and password posted to a login endpoint, which answers
	 * with a SID cookie that expires. Storing the cookie was the first attempt
	 * and it is a widget that works for a while and then reads 403 -- so what
	 * is stored is what does not expire, and the session is fetched.
	 */
	Session *CredentialSession `json:"session,omitempty"`
}

/*
CredentialSession describes how to sign in for a cookie.

Kept as data rather than as a per-service branch in the code, because every
service that works this way works the same way: post two fields to one path and
keep the cookie that comes back. A service that needs something else is a
service this does not cover, which is a better answer than a form with six boxes
on it.
*/
type CredentialSession struct {
	// LoginPath is where the credentials are posted, relative to the widget's
	// own host -- so a service that moves ports does not need re-describing.
	LoginPath string `json:"loginPath"`
	// UserField and PassField name the form fields, because they are not the
	// same everywhere and guessing at them fails silently.
	UserField string `json:"userField"`
	PassField string `json:"passField"`
	User      string `json:"user"`
	Password  string `json:"password"`
	// Referer is sent when the service insists on one. qBittorrent rejects a
	// login without it, which reads as a wrong password.
	Referer bool `json:"referer,omitempty"`
	/*
	 * A sign-in that answers with a token rather than a cookie.
	 *
	 * Format "json" posts a JSON object instead of a form; TokenPath then
	 * names the token in the answer (in the figures' own path syntax) and it
	 * travels as TokenHeader: TokenPrefix+token. Nginx Proxy Manager, Pi-hole
	 * v6, Duplicati and every PocketBase app (Beszel) work this way, and none
	 * of them sets a cookie worth keeping. Same cache, same sign-in again on a
	 * refusal, as the cookie. An empty UserField in this form means the
	 * service asks for a password only.
	 */
	Format      string         `json:"format,omitempty"`
	TokenPath   string         `json:"tokenPath,omitempty"`
	TokenHeader string         `json:"tokenHeader,omitempty"`
	TokenPrefix string         `json:"tokenPrefix,omitempty"`
	Extra       map[string]any `json:"extra,omitempty"`
}

// HealthCredentialFile is the whole set on disk.
type HealthCredentialFile struct {
	Credentials map[string]HealthCredential `json:"credentials"`
}

var errInvalidCredentialID = errors.New("invalid credential id")

var healthCredentialMu sync.Mutex

func healthCredentialFilePath() string {
	return filepath.Join(ResolveDataDir(), "health-credentials.json")
}

func readHealthCredentialFile() HealthCredentialFile {
	data, err := os.ReadFile(healthCredentialFilePath())
	if err != nil {
		return HealthCredentialFile{Credentials: map[string]HealthCredential{}}
	}
	var file HealthCredentialFile
	if err := json.Unmarshal(data, &file); err != nil || file.Credentials == nil {
		return HealthCredentialFile{Credentials: map[string]HealthCredential{}}
	}
	return file
}

// readHealthCredentialFileForWrite is the read before a save: an unreadable
// file is an error, so the save does not keep only the entry it changed.
func readHealthCredentialFileForWrite() (HealthCredentialFile, error) {
	file := HealthCredentialFile{}
	if err := readJSONForWrite(healthCredentialFilePath(), &file); err != nil {
		return HealthCredentialFile{}, err
	}
	if file.Credentials == nil {
		file.Credentials = map[string]HealthCredential{}
	}
	return file, nil
}

// writeHealthCredentialFile persists the set with 0600, for the same reason
// sources.json does: on a multi-user host 0644 means every account can read it.
func writeHealthCredentialFile(file HealthCredentialFile) error {
	if file.Credentials == nil {
		file.Credentials = map[string]HealthCredential{}
	}
	data, err := json.MarshalIndent(file, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(healthCredentialFilePath(), data, 0600)
}

/*
normalizeCredentialID keeps an id usable as a map key and a URL segment.

Same rule as source ids: letters, digits, dash, underscore and colon, so an id
can name the service and the account ("sonarr:attic") without ever needing
escaping on the way to a route.
*/
func normalizeCredentialID(raw string) string {
	id := strings.TrimSpace(raw)
	if id == "" || len(id) > 128 {
		return ""
	}
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case r == '-', r == '_', r == ':', r == '.':
		default:
			return ""
		}
	}
	return id
}

/*
sanitizeHealthCredential drops what cannot be sent and bounds what can.

Header names are checked against the same rule net/http applies, because a name
with a newline in it is a request-splitting attempt rather than a typo, and
because an invalid name would be silently dropped later anyway -- better to
refuse it while someone is looking at the form.
*/
func sanitizeHealthCredential(in HealthCredential) HealthCredential {
	out := HealthCredential{
		Label:         trimToLength(strings.TrimSpace(in.Label), healthCredentialMaxNameLen),
		BasicUser:     trimToLength(strings.TrimSpace(in.BasicUser), healthCredentialMaxValueLen),
		BasicPassword: truncateRunes(in.BasicPassword, healthCredentialMaxValueLen),
	}
	out.Query = sanitizeCredentialQuery(in.Query)
	out.Session = sanitizeCredentialSession(in.Session)
	if len(in.Headers) == 0 {
		return out
	}
	out.Headers = map[string]string{}
	for name, value := range in.Headers {
		if len(out.Headers) >= healthCredentialMaxHeaders {
			break
		}
		name = strings.TrimSpace(name)
		value = strings.TrimSpace(value)
		if name == "" || value == "" {
			continue
		}
		if !validHeaderFieldName(name) || !validHeaderFieldValue(value) {
			continue
		}
		// Host and Content-Length are the transport's to set, and a check sends
		// no body: honouring either would produce a request that describes
		// itself wrongly.
		switch http.CanonicalHeaderKey(name) {
		case "Host", "Content-Length", "Transfer-Encoding", "Connection":
			continue
		}
		out.Headers[http.CanonicalHeaderKey(name)] = trimToLength(value, healthCredentialMaxValueLen)
	}
	if len(out.Headers) == 0 {
		out.Headers = nil
	}
	return out
}

/*
sanitizeCredentialSession bounds a stored sign-in.

The login path is checked to be a path and nothing else: a value with a scheme
or a host in it would send the username and password to whatever that named,
which is a credential-stealing bug rather than a typo. Everything else is
length-bounded like the fields beside it.
*/
func sanitizeCredentialSession(in *CredentialSession) *CredentialSession {
	if in == nil {
		return nil
	}
	path := strings.TrimSpace(in.LoginPath)
	if path == "" || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") {
		return nil
	}
	if in.User == "" && in.Password == "" {
		return nil
	}
	out := &CredentialSession{
		LoginPath: trimToLength(path, healthCredentialMaxValueLen),
		UserField: trimToLength(strings.TrimSpace(in.UserField), healthCredentialMaxNameLen),
		PassField: trimToLength(strings.TrimSpace(in.PassField), healthCredentialMaxNameLen),
		User:      trimToLength(in.User, healthCredentialMaxValueLen),
		Password:  truncateRunes(in.Password, healthCredentialMaxValueLen),
		Referer:   in.Referer,
	}
	if strings.TrimSpace(in.Format) != "json" {
		return out
	}
	out.Format = "json"
	out.TokenPath = trimToLength(strings.TrimSpace(in.TokenPath), healthCredentialMaxNameLen)
	// The header a token travels in is a name the preset chose, so anything
	// that is not a plain header name -- or one the transport owns -- is
	// refused rather than sent.
	header := strings.TrimSpace(in.TokenHeader)
	if header == "" {
		header = "Authorization"
	}
	switch http.CanonicalHeaderKey(header) {
	case "Host", "Content-Length", "Transfer-Encoding", "Connection", "Cookie":
		header = "Authorization"
	}
	if !validHeaderFieldName(header) {
		header = "Authorization"
	}
	out.TokenHeader = header
	// "Bearer " ends in the space that separates it from the token, so it is
	// checked for what it may not hold -- control characters -- rather than
	// trimmed like a header value.
	if printableASCII(in.TokenPrefix) {
		out.TokenPrefix = truncateRunes(in.TokenPrefix, healthCredentialMaxNameLen)
	}
	// Extra login fields are constants a preset adds ("RememberMe": false):
	// a few, short, and only plain values.
	for name, value := range in.Extra {
		name = strings.TrimSpace(name)
		if name == "" || len(name) > healthCredentialMaxNameLen || len(out.Extra) >= healthCredentialMaxHeaders {
			continue
		}
		switch v := value.(type) {
		case bool, float64:
		case string:
			value = trimToLength(v, healthCredentialMaxNameLen)
		default:
			continue
		}
		if out.Extra == nil {
			out.Extra = map[string]any{}
		}
		out.Extra[name] = value
	}
	return out
}

/*
sanitizeCredentialQuery bounds the query parameters a credential may carry.

Same limits as the headers beside it, for the same reason: a name is chosen from
a preset rather than typed freely, so anything unusual here is a mistake or an
attempt rather than a preference. Names are kept as written -- a query string is
case-sensitive where a header is not, and "apikey" is not "APIKey" to SABnzbd.
*/
func sanitizeCredentialQuery(in map[string]string) map[string]string {
	if len(in) == 0 {
		return nil
	}
	out := map[string]string{}
	for name, value := range in {
		if len(out) >= healthCredentialMaxHeaders {
			break
		}
		name = strings.TrimSpace(name)
		value = strings.TrimSpace(value)
		if name == "" || value == "" {
			continue
		}
		// A name with a & or an = in it would end this parameter and start
		// another, which is the query-string form of a split request.
		// A value is encoded when it is sent, so a key may end in ==.
		if strings.ContainsAny(name, "&=?#") {
			continue
		}
		out[trimToLength(name, healthCredentialMaxNameLen)] = trimToLength(value, healthCredentialMaxValueLen)
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// validHeaderFieldName mirrors the token rule from RFC 7230 that net/http
// enforces, so a name refused here is exactly one that would be refused later.
func validHeaderFieldName(name string) bool {
	if name == "" {
		return false
	}
	for _, r := range name {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
		case strings.ContainsRune("!#$%&'*+-.^_`|~", r):
		default:
			return false
		}
	}
	return true
}

// validHeaderFieldValue refuses the control characters that would let a value
// end the header and start something of its own.
func validHeaderFieldValue(value string) bool {
	for _, r := range value {
		if r == '\n' || r == '\r' || r == 0 {
			return false
		}
	}
	return true
}

// lookupHealthCredential reads one entry, or the zero value when the id names
// nothing -- a bookmark pointing at a credential that was deleted checks
// anonymously rather than failing, which is the same answer it gave before the
// credential existed.
func lookupHealthCredential(id string) (HealthCredential, bool) {
	id = normalizeCredentialID(id)
	if id == "" {
		return HealthCredential{}, false
	}
	healthCredentialMu.Lock()
	defer healthCredentialMu.Unlock()
	file := readHealthCredentialFile()
	credential, ok := file.Credentials[id]
	return credential, ok
}

// saveHealthCredential writes one entry, replacing whatever was there.
func saveHealthCredential(id string, credential HealthCredential) error {
	id = normalizeCredentialID(id)
	if id == "" {
		return errInvalidCredentialID
	}
	healthCredentialMu.Lock()
	defer healthCredentialMu.Unlock()
	file, err := readHealthCredentialFileForWrite()
	if err != nil {
		return err
	}
	file.Credentials[id] = sanitizeHealthCredential(credential)
	if err := writeHealthCredentialFile(file); err != nil {
		return err
	}
	healthCredentialChanged(id)
	return nil
}

// deleteHealthCredential forgets one entry.
func deleteHealthCredential(id string) error {
	id = normalizeCredentialID(id)
	if id == "" {
		return errInvalidCredentialID
	}
	healthCredentialMu.Lock()
	defer healthCredentialMu.Unlock()
	file, err := readHealthCredentialFileForWrite()
	if err != nil {
		return err
	}
	delete(file.Credentials, id)
	if err := writeHealthCredentialFile(file); err != nil {
		return err
	}
	healthCredentialChanged(id)
	return nil
}

// healthCredentialEpoch counts the changes to the stored credentials, for a
// cached answer that was read with one of them.
var healthCredentialEpoch atomic.Int64

// healthCredentialChanged: a tile read with the old key does not wait out its time.
func healthCredentialChanged(id string) {
	healthCredentialEpoch.Add(1)
	mediaExpireCredential(id)
}

/*
listHealthCredentials names what is stored without handing back a single secret.

The form needs to offer a choice, which needs labels; it never needs the values,
and a route that returns them is a route that can be asked for them.
*/
func listHealthCredentials() map[string]string {
	healthCredentialMu.Lock()
	defer healthCredentialMu.Unlock()
	file := readHealthCredentialFile()
	labels := map[string]string{}
	for id, credential := range file.Credentials {
		label := credential.Label
		if label == "" {
			label = id
		}
		labels[id] = label
	}
	return labels
}

/*
CredentialSummary describes one entry without describing what is in it.

The list route hands back labels and nothing else, which is right for a picker
and not enough for a screen that edits: a row reading only "Sonarr" cannot say
whether it carries a header or a username, and someone about to replace it has
no way to check they are replacing the right kind of thing.

Header names, never values. A name is what the service documents publicly --
X-Api-Key is written on Sonarr's own settings page -- and the value is the part
that is worth stealing. Basic auth is reported as a flag and a username for the
same reason: the username is on the login screen, the password is not.
*/
type CredentialSummary struct {
	Label string `json:"label"`
	// Headers are the header names this entry sets, sorted so the list does not
	// reshuffle itself between two reads of the same file.
	Headers []string `json:"headers,omitempty"`
	Basic   bool     `json:"basic,omitempty"`
	// BasicUser is shown so a row can say which account it signs in as. The
	// password has no counterpart here and never will.
	BasicUser string `json:"basicUser,omitempty"`
	// Query names the address parameters this credential fills in, the way
	// Headers above names its headers -- so the widget panel can draw a box
	// that says something is set without the value coming back with it.
	Query []string `json:"query,omitempty"`
	// Session says this credential signs in for a cookie, and as whom. The
	// password has no counterpart here, like every other password in this file.
	Session     bool   `json:"session,omitempty"`
	SessionUser string `json:"sessionUser,omitempty"`
}

/*
listHealthCredentialDetails describes each entry, still without a secret.

Beside listHealthCredentials rather than replacing it: the bookmark form and the
widget panel want a name for a dropdown and should not start receiving a
structure they have no use for.
*/
func listHealthCredentialDetails() map[string]CredentialSummary {
	healthCredentialMu.Lock()
	defer healthCredentialMu.Unlock()
	file := readHealthCredentialFile()
	out := make(map[string]CredentialSummary, len(file.Credentials))
	for id, credential := range file.Credentials {
		label := credential.Label
		if label == "" {
			label = id
		}
		summary := CredentialSummary{
			Label:     label,
			Basic:     credential.BasicUser != "" || credential.BasicPassword != "",
			BasicUser: credential.BasicUser,
		}
		for name := range credential.Headers {
			summary.Headers = append(summary.Headers, name)
		}
		sort.Strings(summary.Headers)
		for name := range credential.Query {
			summary.Query = append(summary.Query, name)
		}
		sort.Strings(summary.Query)
		if credential.Session != nil {
			summary.Session = true
			summary.SessionUser = credential.Session.User
		}
		out[id] = summary
	}
	return out
}

/*
credentialHeaderNames lists the headers this credential puts on a request.

Authorization is in the list whenever basic auth is set, even though net/http
drops it on a redirect of its own accord: its rule is a domain match, so a
redirect to a sibling host under the same domain keeps it. The rule here is the
host, exactly, and saying so in one place beats relying on two rules that nearly
agree.
*/
func credentialHeaderNames(credential HealthCredential) []string {
	names := make([]string, 0, len(credential.Headers)+1)
	for name := range credential.Headers {
		names = append(names, name)
	}
	if credential.BasicUser != "" {
		names = append(names, "Authorization")
	}
	// A widget's session (cookie or token header) is as much a secret, and it
	// followed a redirect to another host or port.
	if credential.Session != nil {
		if name := sessionHeaderName(credential.Session); name != "" {
			names = append(names, name)
		}
	}
	return names
}

/*
credentialRedirectCheck keeps a secret from following a redirect off its host.

A credential is stored for one service. net/http copies the headers of a request
onto the redirect it follows, so a monitored host that answers 302 -- because it
was misconfigured, or because somebody arranged it -- receives this install's
API key at whatever address it named. The address itself is already checked by
the wrapper below; this is about what the request carries once it gets there.

Host and port, not the hostname alone. On the machines this runs on, every
service is the same hostname on a different port: a key for Sonarr on :8989 has
no business arriving at whatever answers :9999, and a rule that compared only
names would have called those the same place. The cost is that a redirect which
changes an explicit port -- http://nas:5000 to https://nas:5001 -- strips too,
and the check then reports what an anonymous request sees. That is the safe
direction to be wrong in.

Stripped rather than refused, so a service that legitimately redirects to a
login host is still reachable.
*/
func credentialRedirectCheck(credential HealthCredential, next func(*http.Request, []*http.Request) error) func(*http.Request, []*http.Request) error {
	names := credentialHeaderNames(credential)
	return func(req *http.Request, via []*http.Request) error {
		if next != nil {
			if err := next(req, via); err != nil {
				return err
			}
		}
		if len(names) == 0 || len(via) == 0 || req.URL == nil || via[0].URL == nil {
			return nil
		}
		if strings.EqualFold(req.URL.Host, via[0].URL.Host) {
			return nil
		}
		for _, name := range names {
			req.Header.Del(name)
		}
		logWarn(logComponentHealth, "%s redirected to %s; the stored credential was not sent on",
			via[0].URL.Host, req.URL.Host)
		return nil
	}
}

/*
applyHealthCredential puts the stored secrets on a request.

Basic auth is built here rather than stored as a header, so nobody has to
base64 anything by hand and a rotated password is one field rather than a
re-encoded blob. An explicit Authorization header wins: someone who typed one
meant it.
*/
func applyHealthCredential(req *http.Request, credential HealthCredential) {
	if req == nil {
		return
	}
	for name, value := range credential.Headers {
		req.Header.Set(name, value)
	}
	applyCredentialQuery(req, credential)
	if credential.BasicUser != "" && req.Header.Get("Authorization") == "" {
		req.SetBasicAuth(credential.BasicUser, credential.BasicPassword)
	}
}

/*
applyCredentialQuery fills a key into the address, for the services that take it
there and nowhere else.

SABnzbd, Tautulli and Pi-hole v5 offer no header form at all, so the choice was
never "header or query" -- it was "in the credential file, or in the widget's own
url". A url is stored in bookmarks-N.json, which is in the backup allowlist and
in every export, so the second answer puts a working key in a ZIP that travels.
The stored address keeps a placeholder and the value is put on here, one request
at a time.

A parameter already carrying a real value is left alone: someone who typed their
key into the address by hand meant it, and overwriting it would break a widget
that was working. The placeholder shape is what marks a slot as free -- and an
empty value counts as free too, since "?apikey=" is a slot nobody filled.

Usually there is no slot at all. The presets stopped writing the parameter into
the address once the panel started asking for the key properly: showing
"apikey=YOUR_KEY" beside a box asking for that same key is the confusion this
was meant to end. It is still recognised, because a widget saved before that
change has the placeholder stored and must go on working.
*/
func applyCredentialQuery(req *http.Request, credential HealthCredential) {
	if len(credential.Query) == 0 || req.URL == nil {
		return
	}
	query := req.URL.Query()
	for name, value := range credential.Query {
		name = strings.TrimSpace(name)
		if name == "" || value == "" {
			continue
		}
		if existing := query.Get(name); existing != "" && !isCredentialPlaceholder(existing) {
			continue
		}
		query.Set(name, value)
	}
	req.URL.RawQuery = query.Encode()
}

// withoutCredentialQuery is the address with the credential's query keys taken
// out. The landed address becomes the drift baseline on the bookmark, and the
// credential file exists to keep that key out of the bookmark files.
func withoutCredentialQuery(raw string, credential HealthCredential) string {
	if len(credential.Query) == 0 || raw == "" {
		return raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	query := u.Query()
	for name := range credential.Query {
		query.Del(strings.TrimSpace(name))
	}
	u.RawQuery = query.Encode()
	return u.String()
}

/*
isCredentialPlaceholder reports the YOUR_KEY shape the presets fill an address
with.

Deliberately narrow: uppercase, underscores and digits behind a YOUR_ prefix, so
a key that happens to be uppercase is not mistaken for a slot to overwrite. The
presets are the only thing that writes these, and they all write this shape.
*/
func isCredentialPlaceholder(value string) bool {
	if !strings.HasPrefix(value, "YOUR_") {
		return false
	}
	for _, r := range value {
		switch {
		case r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '_':
		default:
			return false
		}
	}
	return true
}

/*
HealthCredentialsHandler answers /api/health/credentials.

GET lists ids and labels — never a value, because a route that returns secrets
is a route that can be asked for them, and nothing on screen needs them back.
PUT stores one, DELETE forgets one. Behind the write token, like every other
route that changes stored state.
*/
func (h *Handlers) HealthCredentialsHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	w.Header().Set("Content-Type", "application/json")

	if r.Method == http.MethodGet {
		// credentials stays exactly what it was, for the two pickers that read
		// it; details is beside it for the screen that edits.
		_ = json.NewEncoder(w).Encode(map[string]any{
			"credentials": listHealthCredentials(),
			"details":     listHealthCredentialDetails(),
		})
		return
	}

	if !h.requireWriteAccess(w, r) {
		return
	}

	switch r.Method {
	case http.MethodPut:
		var body struct {
			ID string `json:"id"`
			HealthCredential
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<10)).Decode(&body); err != nil {
			http.Error(w, "Invalid request body", http.StatusBadRequest)
			return
		}
		if err := saveHealthCredential(body.ID, body.HealthCredential); err != nil {
			http.Error(w, "Invalid credential id", http.StatusBadRequest)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"credentials": listHealthCredentials(),
			"details":     listHealthCredentialDetails(),
		})

	case http.MethodDelete:
		if err := deleteHealthCredential(r.URL.Query().Get("id")); err != nil {
			http.Error(w, "Invalid credential id", http.StatusBadRequest)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"credentials": listHealthCredentials(),
			"details":     listHealthCredentialDetails(),
		})

	default:
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
	}
}

/*
widgetCredentialPrefix marks an entry as belonging to one custom widget.

The config panel derives this id from the widget rather than asking anyone to
name a secret, so the prefix is the one durable difference between "a key that
exists because somebody filled in a widget" and "a sign-in somebody made on
purpose and pointed several checks at".
*/
const widgetCredentialPrefix = "widget:"

/*
HealthCredentialRevealHandler hands back one stored secret, for one widget.

This is the deliberate exception to the rule the rest of this file keeps: a
value written here does not come back. It exists because the panel that stores a
key is also the panel where "what did I actually paste in there" is the question
that cannot otherwise be answered -- an Authorization header missing its "Bearer"
prefix looks identical to a correct one from the outside, and the only way to
see the difference was to read the file over somebody's shoulder.

Three things keep the exception narrow, and all three are the point:

  - Only widget: ids. A shared sign-in is pointed at by several checks and was
    named on purpose; it stays write-only, so this route cannot be used to walk
    the credential store.
  - One field per request, named. There is no shape here that returns
    everything, so a caller has to already know what it is asking for.
  - Behind the write token, and logged. Revealing is a write-shaped act even
    though it changes nothing, and it leaves a trace.
*/
func (h *Handlers) HealthCredentialRevealHandler(w http.ResponseWriter, r *http.Request) {
	h.setCORSHeaders(w, r)
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	// The same gate PUT and DELETE sit behind. Reading a secret is not a
	// lesser act than replacing one.
	if !h.requireWriteAccess(w, r) {
		return
	}
	w.Header().Set("Content-Type", "application/json")

	id := normalizeCredentialID(r.URL.Query().Get("id"))
	if id == "" || !strings.HasPrefix(id, widgetCredentialPrefix) {
		// Deliberately the same answer as an id that does not exist: a caller
		// probing this route learns nothing about which shared sign-ins are
		// stored.
		http.Error(w, "Unknown credential", http.StatusNotFound)
		return
	}
	credential, ok := lookupHealthCredential(id)
	if !ok {
		http.Error(w, "Unknown credential", http.StatusNotFound)
		return
	}

	field := strings.TrimSpace(r.URL.Query().Get("field"))
	var value string
	switch {
	case field == "basicPassword":
		value = credential.BasicPassword
	case strings.HasPrefix(field, "query:"):
		// The address form, named the way the panel names it. Same rule as a
		// header: one field, asked for by name.
		if credential.Query != nil {
			value = credential.Query[strings.TrimPrefix(field, "query:")]
		}
	case field != "":
		// A header, by name. Canonicalised so the caller may ask with whatever
		// casing the form showed it in.
		if credential.Headers != nil {
			value = credential.Headers[http.CanonicalHeaderKey(field)]
		}
	}
	if value == "" {
		http.Error(w, "Unknown field", http.StatusNotFound)
		return
	}

	// Named, not valued: the log says a secret was read and which one, so the
	// trace is useful without the trace itself becoming a second copy.
	logWarn(logComponentHealth, "the stored secret for %s (%s) was revealed to the config panel", id, field)
	_ = json.NewEncoder(w).Encode(map[string]any{"value": value})
}

/*
Signing in for a cookie, and keeping it only as long as it works.

qBittorrent hands out a SID that expires, so the widget has to be able to sign
in again -- but signing in before every refresh would mean a login request per
tile per interval against somebody's own machine. The cookie is held in memory
and reused; the retry on a refusal is what makes an expiry self-correcting,
rather than a timer guessing at how long the service keeps a session.

In memory rather than in the credential file: a session is not a secret worth
persisting, it is one the service will hand out again on request. Losing it on a
restart costs one login.
*/
var (
	credentialSessionMu    sync.Mutex
	credentialSessionCache = map[string]credentialSessionEntry{}
)

type credentialSessionEntry struct {
	value string
	at    time.Time
}

// credentialSessionMaxAge is how long a session is reused before signing in
// again. Not every service refuses an expired token: PocketBase (Beszel)
// treats one as a guest and answers 200 with an empty list, and the tile then
// read "0 systems" for good.
const credentialSessionMaxAge = time.Hour

// credentialSessionKey identifies a session by who it belongs to, where it
// signs in and the password it signed in with: two widgets on the same host
// with different accounts do not share a cookie, and a draft with a wrong
// password is not answered with the stored one's session.
func credentialSessionKey(host string, session *CredentialSession) string {
	h := fnv.New64a()
	_, _ = h.Write([]byte(session.Password))
	return fmt.Sprintf("%s|%s|%s|%x", host, session.LoginPath, session.User, h.Sum64())
}

// credentialSessionUnder is the session of a service behind a base path
// (http://nas/qbittorrent): it signs in under that path as well.
func credentialSessionUnder(server string, session *CredentialSession) *CredentialSession {
	if session == nil {
		return nil
	}
	base, err := url.Parse(server)
	if err != nil {
		return session
	}
	path := strings.TrimRight(base.Path, "/")
	if path == "" || session.LoginPath == "" || strings.HasPrefix(session.LoginPath, path+"/") {
		return session
	}
	under := *session
	under.LoginPath = path + "/" + strings.TrimLeft(session.LoginPath, "/")
	return &under
}

func cachedCredentialSession(key string) (string, bool) {
	credentialSessionMu.Lock()
	defer credentialSessionMu.Unlock()
	entry, ok := credentialSessionCache[key]
	if !ok || time.Since(entry.at) > credentialSessionMaxAge {
		return "", false
	}
	return entry.value, true
}

var (
	credentialSignInMu    sync.Mutex
	credentialSignInLocks = map[string]*sync.Mutex{}
)

/*
freshCredentialSession signs in once for every request that needs it. Three
widgets on one Pi-hole, refused after a restart, each threw away the shared
session and signed in again: three logins, each a seat the service counts. One
signs in; the others take its session. stale is the session the caller was
refused with, so one stored since is used rather than replaced.
*/
func (h *Handlers) freshCredentialSession(ctx context.Context, u *url.URL, session *CredentialSession, key, stale string) (string, error) {
	credentialSignInMu.Lock()
	mu := credentialSignInLocks[key]
	if mu == nil {
		mu = &sync.Mutex{}
		credentialSignInLocks[key] = mu
	}
	credentialSignInMu.Unlock()
	mu.Lock()
	defer mu.Unlock()
	if cookie, ok := cachedCredentialSession(key); ok && cookie != stale {
		return cookie, nil
	}
	fresh, err := h.signInForCookie(ctx, u, session)
	if err != nil {
		return "", err
	}
	storeCredentialSession(key, fresh)
	return fresh, nil
}

func storeCredentialSession(key, cookie string) {
	credentialSessionMu.Lock()
	defer credentialSessionMu.Unlock()
	if cookie == "" {
		delete(credentialSessionCache, key)
		return
	}
	credentialSessionCache[key] = credentialSessionEntry{value: cookie, at: time.Now()}
}

/*
signInForCookie posts the stored username and password and keeps what comes back.

The cookie is taken from Set-Cookie rather than from a body: a service that signs
you in says so in the header, and qBittorrent's body is the word "Ok." A body
that says Ok with no cookie beside it is a failed login that answered 200, which
is worth telling apart from a working one.
*/
func (h *Handlers) signInForCookie(ctx context.Context, base *url.URL, session *CredentialSession) (string, error) {
	if session == nil || session.LoginPath == "" {
		return "", errors.New("this sign-in does not say where to log in")
	}
	target := *base
	target.Path = session.LoginPath
	target.RawQuery = ""
	if session.Format == "json" {
		return h.signInForToken(ctx, base, target, session)
	}

	form := url.Values{}
	userField := session.UserField
	if userField == "" {
		userField = "username"
	}
	passField := session.PassField
	if passField == "" {
		passField = "password"
	}
	form.Set(userField, session.User)
	form.Set(passField, session.Password)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target.String(),
		strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("User-Agent", "nextDash Widget/1.0")
	if session.Referer {
		// qBittorrent refuses a login without one, and the refusal looks
		// exactly like a wrong password.
		req.Header.Set("Referer", base.Scheme+"://"+base.Host)
	}

	client := h.outboundHTTPClient(customWidgetTimeout, 0)
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer drainAndCloseResponse(resp)

	for _, cookie := range resp.Cookies() {
		if cookie.Value != "" {
			return cookie.Name + "=" + cookie.Value, nil
		}
	}
	return "", fmt.Errorf("signing in answered %d without a session", resp.StatusCode)
}

func printableASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < 0x20 || s[i] > 0x7e {
			return false
		}
	}
	return true
}

// sessionHeaderName is where what signing in gave back travels: the cookie,
// or the header the token-login names.
func sessionHeaderName(session *CredentialSession) string {
	if session != nil && session.Format == "json" && session.TokenPath != "" {
		return session.TokenHeader
	}
	return "Cookie"
}

/*
signInForToken posts a JSON sign-in and reads the token out of the answer.

The answer is read rather than its headers: these services hand the token back
in the body (NPM's "token", Duplicati's "AccessToken", Pi-hole's
"session.sid"). An answer without one -- a wrong password that still said 200,
or NPM asking a 2FA account for its second factor -- is a failed sign-in, said
so, and not tried again in a loop. Without a TokenPath the form is JSON but
the session is still a cookie.
*/
func (h *Handlers) signInForToken(ctx context.Context, base *url.URL, target url.URL, session *CredentialSession) (string, error) {
	body := map[string]any{}
	for name, value := range session.Extra {
		body[name] = value
	}
	if session.UserField != "" {
		body[session.UserField] = session.User
	}
	passField := session.PassField
	if passField == "" {
		passField = "password"
	}
	body[passField] = session.Password
	payload, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target.String(), bytes.NewReader(payload))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "nextDash Widget/1.0")
	if session.Referer {
		req.Header.Set("Referer", base.Scheme+"://"+base.Host)
	}
	resp, err := h.outboundHTTPClient(customWidgetTimeout, 0).Do(req)
	if err != nil {
		return "", err
	}
	defer drainAndCloseResponse(resp)
	if session.TokenPath == "" {
		for _, cookie := range resp.Cookies() {
			if cookie.Value != "" {
				return cookie.Name + "=" + cookie.Value, nil
			}
		}
		return "", fmt.Errorf("signing in answered %d without a session", resp.StatusCode)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("signing in answered %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return "", err
	}
	var document any
	if err := json.Unmarshal(raw, &document); err != nil {
		return "", errors.New("signing in did not answer JSON")
	}
	value, ok := customWidgetLookup(document, session.TokenPath)
	token, isText := value.(string)
	if !ok || !isText || strings.TrimSpace(token) == "" {
		return "", errors.New("signing in answered without a token")
	}
	return session.TokenPrefix + strings.TrimSpace(token), nil
}
