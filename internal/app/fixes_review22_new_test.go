package app

import (
	"context"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/mux"
)

// An open log window does not hold up the stop.
func TestReview22AnOpenLogDoesNotHoldTheStop(t *testing.T) {
	old, oldEnd := dockerLogStreams, endDockerLogStreams
	dockerLogStreams, endDockerLogStreams = context.WithCancel(context.Background())
	t.Cleanup(func() { endDockerLogStreams(); dockerLogStreams, endDockerLogStreams = old, oldEnd })
	f := startFakeDocker(t)
	f.add(fakeContainer{ID: strings.Repeat("a", 64), Name: "web", State: "running", Status: "Up 1 hour", FollowLate: "late", FollowDelay: 6 * time.Second})
	h, _ := healthRecheckTestHandlers(t, `{"allowLocalBookmarks":true}`)
	r := mux.NewRouter()
	r.HandleFunc("/api/docker/containers/{id}/logs/stream", h.DockerContainerLogStreamHandler)
	srv := &http.Server{Handler: r}
	srv.RegisterOnShutdown(endDockerLogStreams)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = srv.Serve(ln) }()
	resp, err := http.Get("http://" + ln.Addr().String() + "/api/docker/containers/web/logs/stream")
	if err != nil || resp.StatusCode != http.StatusOK {
		t.Fatalf("%v %v", resp, err)
	}
	defer resp.Body.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		t.Errorf("%v", err)
	}
}
