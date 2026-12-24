package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/gorilla/mux"
)

/*
An MCP server, so an assistant can read and add bookmarks.

The reason this exists rather than "point the model at the REST API": an
assistant cannot discover a REST API. It can be told about one in a prompt, and
then the prompt is a copy of the API that goes stale. MCP is the same endpoints
with a discovery call in front, so the model asks what this install can do and
gets an answer that is generated from the same code that serves it.

Written against the stdlib rather than the official SDK. The SDK is not a large
dependency, but this whole program has one, and what is needed here is a JSON
envelope, four tool descriptions and a switch -- the SDK's value is in the
transports and session handling that the current revision no longer requires.

Three deliberate restrictions:

Off unless switched on. This endpoint answers questions about every bookmark in
the install, and adding "somebody could read my whole dashboard" to a default
install is not a thing to do quietly.

Origin is checked. A browser will happily let any page on the internet POST to
localhost, and a local server that answers those posts is a page away from
being read by whoever the reader visited last. Same-origin or no Origin header
at all (which is what a non-browser client sends) gets through; anything else
does not.

Writing goes through the same handler the browser uses. The duplicate check,
the URL validation, the activity log and the outgoing webhook all live there,
and a second path into the store would be a second place for all four to be
forgotten.
*/

// mcpProtocolVersion is the revision this speaks. A client asking for another
// one is answered in its own version when it is one we know, because the
// negotiation exists precisely so neither side has to be upgraded first.
const mcpProtocolVersion = "2026-07-28"

var mcpSupportedVersions = map[string]bool{
	"2026-07-28": true,
	"2025-06-18": true,
	"2025-03-26": true,
}

// mcpSearchDefaultLimit and mcpSearchMaxLimit bound a result set. A model pays
// for every token of the answer, so "all 4000 bookmarks" is not a useful reply
// to a search even when it is the true one.
const (
	mcpSearchDefaultLimit = 20
	mcpSearchMaxLimit     = 100
)

// clampLimit turns whatever a client sent into a usable page size: zero,
// negative or missing means the default, and anything above max is max.
func clampLimit(n, def, max int) int {
	if n <= 0 {
		return def
	}
	if n > max {
		return max
	}
	return n
}

type jsonRPCRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

type jsonRPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type jsonRPCResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *jsonRPCError   `json:"error,omitempty"`
}

// The JSON-RPC codes this uses. Standard values: a client library maps them to
// its own errors, and inventing numbers here would produce "unknown error".
const (
	jsonRPCParseError     = -32700
	jsonRPCInvalidRequest = -32600
	jsonRPCMethodNotFound = -32601
	jsonRPCInvalidParams  = -32602
	jsonRPCInternalError  = -32603
)

// The switches a tool can sit behind. A tool in no group is always on while the
// endpoint itself is.
const (
	mcpGroupBookmarksWrite    = "bookmarksWrite"
	mcpGroupHealthInbox       = "healthInbox"
	mcpGroupContainersRead    = "containersRead"
	mcpGroupContainersControl = "containersControl"
	mcpGroupSettingsOverview  = "settingsOverview"
	mcpGroupNetTools          = "netTools"
)

// mcpToolGroup says which switch a tool belongs to; "" means always on.
func mcpToolGroup(name string) string {
	switch name {
	case "update_bookmark", "move_bookmark", "delete_bookmark", "create_category", "rename_category":
		return mcpGroupBookmarksWrite
	case "get_health_summary", "list_health_issues", "list_inbox", "query_bookmarks", "get_stats", "get_bookmark_history", "service_get":
		return mcpGroupHealthInbox
	case "list_containers", "get_container", "get_container_logs", "query_containers":
		return mcpGroupContainersRead
	case "get_settings_overview", "get_app_status":
		return mcpGroupSettingsOverview
	case "container_action":
		return mcpGroupContainersControl
	case "run_network_test", "list_net_checks", "get_net_check", "set_net_check", "delete_net_check":
		return mcpGroupNetTools
	}
	return ""
}

func mcpGroupEnabled(s Settings, group string) bool {
	switch group {
	case "":
		return true
	case mcpGroupBookmarksWrite:
		return s.MCPBookmarksWrite
	case mcpGroupHealthInbox:
		return s.MCPHealthInbox
	case mcpGroupContainersRead:
		return s.MCPContainersRead
	case mcpGroupContainersControl:
		return s.MCPContainersControl
	case mcpGroupSettingsOverview:
		return s.MCPSettingsOverview
	case mcpGroupNetTools:
		return s.MCPNetTools
	}
	return false
}

// mcpAnnotations is the MCP annotations object: hints a client uses to decide
// whether a call needs a confirmation.
func mcpAnnotations(readOnly, destructive bool) map[string]any {
	out := map[string]any{"readOnlyHint": readOnly}
	if !readOnly {
		out["destructiveHint"] = destructive
	}
	return out
}

type mcpContextKey struct{}

var mcpCtxKey = mcpContextKey{}

// requestFromMCP is true for a request built by mcpInner, so a handler can tell
// an assistant's call from a browser's.
func requestFromMCP(r *http.Request) bool {
	v, _ := r.Context().Value(mcpCtxKey).(bool)
	return v
}

// mcpLogRequest is the caller's request marked as coming through MCP, for the
// activity log of a handler that does not log by itself.
func mcpLogRequest(r *http.Request) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), mcpCtxKey, true))
}

type aiContextKey struct{}

// aiAssistantRequest marks a request as the in-app assistant's. mcpInner
// derives its inner context from r.Context(), so the mark reaches the
// browser's handlers unchanged.
func aiAssistantRequest(r *http.Request) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), aiContextKey{}, true))
}

func requestFromAssistant(r *http.Request) bool {
	v, _ := r.Context().Value(aiContextKey{}).(bool)
	return v
}

// mcpToolSource names who ran a tool, for the activity log.
func mcpToolSource(r *http.Request) string {
	if requestFromAssistant(r) {
		return "assistant"
	}
	return "mcp"
}

// mcpToolIsWrite reads the definition's own annotations. A missing hint counts
// as a write, which is also what the MCP spec defaults readOnlyHint to.
func mcpToolIsWrite(def map[string]any) bool {
	ann, _ := def["annotations"].(map[string]any)
	readOnly, ok := ann["readOnlyHint"].(bool)
	return !ok || !readOnly
}

// mcpToolIsDestructive reads destructiveHint from the tool's definition,
// whether or not its group is on. An unknown name is not destructive.
func mcpToolIsDestructive(name string) bool {
	for _, def := range mcpAllToolDefinitions() {
		if def["name"] == name {
			ann, _ := def["annotations"].(map[string]any)
			destructive, _ := ann["destructiveHint"].(bool)
			return destructive
		}
	}
	return false
}

// mcpNeedsToken is nil when the caller may write, otherwise the refusal.
func mcpNeedsToken(r *http.Request) map[string]any {
	if hasWriteAccess(r) {
		return nil
	}
	return map[string]any{"error": "This tool needs the write token."}
}

/*
mcpInner runs one of the browser's own handlers on behalf of a tool call.

The write token and the caller's address travel on, so the handler's own checks
see the same caller the MCP endpoint did.
*/
func (h *Handlers) mcpInner(r *http.Request, method, path string, body any, vars map[string]string, handler http.HandlerFunc) (*bufferedResponse, error) {
	var reader *bytes.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		reader = bytes.NewReader(payload)
	} else {
		reader = bytes.NewReader(nil)
	}
	ctx := context.WithValue(r.Context(), mcpCtxKey, true)
	inner, err := http.NewRequestWithContext(ctx, method, path, reader)
	if err != nil {
		return nil, err
	}
	if body != nil {
		inner.Header.Set("Content-Type", "application/json")
	}
	if token := r.Header.Get("X-NextDash-Token"); token != "" {
		inner.Header.Set("X-NextDash-Token", token)
	}
	if agent := r.Header.Get("User-Agent"); agent != "" {
		inner.Header.Set("User-Agent", agent)
	}
	inner.RemoteAddr = r.RemoteAddr
	if vars != nil {
		inner = mux.SetURLVars(inner, vars)
	}
	recorder := &bufferedResponse{header: http.Header{}}
	handler(recorder, inner)
	return recorder, nil
}

// mcpErrorFrom turns a refused inner response into a tool error. The duplicate
// refusal answers in JSON and says where the link already lives, which is the
// useful half of it; anything else is the plain text the handler wrote.
func mcpErrorFrom(rec *bufferedResponse) map[string]any {
	message := strings.TrimSpace(rec.body.String())
	var refusal map[string]any
	if json.Unmarshal(rec.body.Bytes(), &refusal) == nil {
		refusal["error"] = firstString(refusal["message"], "The request was refused.")
		delete(refusal, "message")
		return refusal
	}
	if message == "" {
		message = fmt.Sprintf("The request was refused (HTTP %d).", rec.status)
	}
	return map[string]any{"error": message}
}

/*
mcpToolDefinitions is what tools/list answers.

Descriptions are written for a model deciding whether to call the tool, which
is a different reader from the one the config screen is written for: it needs
to know what the tool returns and when it is the wrong one, and it has no
screen to look at while it decides.
*/
func mcpToolDefinitions(s Settings) []map[string]any {
	all := mcpAllToolDefinitions()
	out := make([]map[string]any, 0, len(all))
	for _, tool := range all {
		name, _ := tool["name"].(string)
		if mcpGroupEnabled(s, mcpToolGroup(name)) {
			out = append(out, tool)
		}
	}
	return out
}

func mcpAllToolDefinitions() []map[string]any {
	all := append(mcpCoreToolDefinitions(), mcpBookmarksWriteDefinitions()...)
	all = append(all, mcpHealthInboxDefinitions()...)
	all = append(all, mcpQueryDefinitions()...)
	all = append(all, mcpHistoryDefinitions()...)
	all = append(all, mcpContainersReadDefinitions()...)
	all = append(all, mcpQueryContainersDefinitions()...)
	all = append(all, mcpServiceDefinitions()...)
	all = append(all, mcpSettingsOverviewDefinitions()...)
	all = append(all, mcpAppStatusDefinitions()...)
	all = append(all, mcpNetToolsDefinitions()...)
	return append(all, mcpContainersControlDefinitions()...)
}

func mcpCoreToolDefinitions() []map[string]any {
	return []map[string]any{
		{
			"name":        "search_bookmarks",
			"annotations": mcpAnnotations(true, false),
			"description": "Search the bookmarks in this nextDash install by name, URL, tag or note. " +
				"Returns the matching bookmarks with the page and category they are filed under. " +
				"Use an empty query to list what is there.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"query": map[string]any{
						"type": "string",
						"description": "Words to look for. Every word must appear somewhere in the bookmark. " +
							"Also takes the search bar's filters: host:github.com (site: is the same; the host contains it), " +
							"added: and opened: with today, week, month or year, opened:never, or a range such as added:<30d or opened:>90d " +
							"(< newer, > older; d, w, m, y; opened:>90d includes never opened). A leading minus leaves them out: -opened:never.",
					},
					"tag": map[string]any{
						"type":        "string",
						"description": "Only bookmarks carrying this tag.",
					},
					"limit": map[string]any{
						"type":        "integer",
						"description": fmt.Sprintf("How many to return, at most %d. Defaults to %d.", mcpSearchMaxLimit, mcpSearchDefaultLimit),
					},
				},
			},
		},
		{
			"name":        "get_bookmark",
			"annotations": mcpAnnotations(true, false),
			"description": "Look up one bookmark by its exact URL, with everything stored about it: " +
				"note, tags, when it was added, when it was last opened, and whether its last check succeeded. " +
				"Also usage {opens, last_opened, added}; with Health and Inbox: read on, health {status, score, reasons, flags, last_checked} and monitoring {monitored, interval_minutes, uptime_percent, avg_response_ms}; " +
				"with Containers: read on, the container linked to it {name, state, via} or null.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"url": map[string]any{"type": "string", "description": "The bookmark's URL."},
				},
				"required": []string{"url"},
			},
		},
		{
			"name":        "list_tags",
			"annotations": mcpAnnotations(true, false),
			"description": "Every tag in use, with how many bookmarks carry it. " +
				"Useful before searching, since tags are the reader's own vocabulary and cannot be guessed.",
			"inputSchema": map[string]any{"type": "object", "properties": map[string]any{}},
		},
		{
			"name":        "list_pages",
			"annotations": mcpAnnotations(true, false),
			"description": "The pages in this install with their categories, each with its id. " +
				"Call this before add_bookmark when the bookmark should land somewhere other than the first page, " +
				"since page and category ids cannot be guessed.",
			"inputSchema": map[string]any{"type": "object", "properties": map[string]any{}},
		},
		{
			"name":        "add_bookmark",
			"annotations": mcpAnnotations(false, false),
			"description": "Add a bookmark. Fails if the URL is already filed on the page it would land on. " +
				"Leave page empty to use the first page.",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"url":      map[string]any{"type": "string", "description": "The address to save."},
					"name":     map[string]any{"type": "string", "description": "What to call it. Defaults to the host."},
					"page":     map[string]any{"type": "integer", "description": "Page id to file it on."},
					"category": map[string]any{"type": "string", "description": "Category id on that page."},
					"tags":     map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
					"note":     map[string]any{"type": "string", "description": "A note to keep with it."},
				},
				"required": []string{"url"},
			},
		},
	}
}

/*
MCPHandler is the whole server: one POST endpoint carrying JSON-RPC.

No GET, no event stream and no session id. The current revision makes all three
optional, and none of them buys anything for a server whose calls all answer
immediately.
*/
func (h *Handlers) MCPHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if !h.store.GetSettings().MCPEnabled {
		http.Error(w, "The MCP endpoint is switched off", http.StatusNotFound)
		return
	}
	if !mcpOriginAllowed(r) {
		// Deliberately not an RPC error: the request never became a
		// conversation, and answering one would be answering the page that
		// should not have been able to ask.
		http.Error(w, "Origin not allowed", http.StatusForbidden)
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req jsonRPCRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeJSONRPC(w, jsonRPCResponse{JSONRPC: "2.0", Error: &jsonRPCError{
			Code: jsonRPCParseError, Message: "Could not parse the request",
		}})
		return
	}

	// A notification has no id and takes no answer -- 202 with an empty body is
	// what the spec asks for, and a client that sent "initialized" is not
	// waiting for anything.
	if len(req.ID) == 0 {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	if req.JSONRPC != "2.0" {
		writeJSONRPC(w, jsonRPCResponse{JSONRPC: "2.0", ID: req.ID, Error: &jsonRPCError{
			Code: jsonRPCInvalidRequest, Message: "Expected jsonrpc 2.0",
		}})
		return
	}

	// An update pulls an image and can run for minutes; the inner handler cannot
	// stretch this writer's deadline (it only sees a buffer), so it is done here.
	if mcpIsContainerAction(req) {
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(dockerActionTimeout + time.Minute))
	}
	writeJSONRPC(w, h.dispatchMCP(r, req))
}

func mcpIsContainerAction(req jsonRPCRequest) bool {
	if req.Method != "tools/call" {
		return false
	}
	var p struct {
		Name string `json:"name"`
	}
	return json.Unmarshal(req.Params, &p) == nil && p.Name == "container_action"
}

func writeJSONRPC(w http.ResponseWriter, resp jsonRPCResponse) {
	w.Header().Set("Content-Type", "application/json")
	// Always 200: a JSON-RPC error is a successful exchange carrying a refusal,
	// and a client reading the status instead of the body would see a transport
	// failure where there is an answer.
	_ = json.NewEncoder(w).Encode(resp)
}

func (h *Handlers) dispatchMCP(r *http.Request, req jsonRPCRequest) jsonRPCResponse {
	resp := jsonRPCResponse{JSONRPC: "2.0", ID: req.ID}
	switch req.Method {
	case "initialize":
		resp.Result = h.mcpInitialize(req.Params)
	case "ping":
		// The spec's keepalive. An empty object is the whole answer.
		resp.Result = map[string]any{}
	case "tools/list":
		resp.Result = map[string]any{"tools": mcpToolDefinitions(h.store.GetSettings())}
	case "tools/call":
		result, err := h.mcpCallTool(r, req.Params)
		if err != nil {
			resp.Error = err
			return resp
		}
		resp.Result = result
	default:
		resp.Error = &jsonRPCError{Code: jsonRPCMethodNotFound, Message: "Unknown method: " + req.Method}
	}
	return resp
}

func (h *Handlers) mcpInitialize(params json.RawMessage) map[string]any {
	var body struct {
		ProtocolVersion string `json:"protocolVersion"`
	}
	_ = json.Unmarshal(params, &body)
	version := mcpProtocolVersion
	if mcpSupportedVersions[body.ProtocolVersion] {
		version = body.ProtocolVersion
	}
	title := strings.TrimSpace(h.store.GetSettings().CustomTitle)
	if title == "" {
		title = "nextDash"
	}
	return map[string]any{
		"protocolVersion": version,
		// Only tools. No resources and no prompts: a resource list would be
		// every bookmark as a URI, which is the same data search_bookmarks
		// returns and a far larger thing to hand a model unasked.
		"capabilities": map[string]any{"tools": map[string]any{}},
		"serverInfo": map[string]any{
			"name":    "nextdash",
			"title":   title,
			"version": buildVersion,
		},
	}
}

func (h *Handlers) mcpCallTool(r *http.Request, params json.RawMessage) (map[string]any, *jsonRPCError) {
	var body struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(params, &body); err != nil {
		return nil, &jsonRPCError{Code: jsonRPCInvalidParams, Message: "Could not read the tool call"}
	}

	if !mcpGroupEnabled(h.store.GetSettings(), mcpToolGroup(body.Name)) {
		return nil, &jsonRPCError{Code: jsonRPCInvalidParams, Message: "Unknown tool: " + body.Name}
	}

	switch body.Name {
	case "list_pages":
		return mcpToolResult(h.mcpListPages()), nil
	case "search_bookmarks":
		return mcpToolResult(h.mcpSearchBookmarks(body.Arguments)), nil
	case "get_bookmark":
		return mcpToolResult(h.mcpGetBookmark(r, body.Arguments)), nil
	case "list_tags":
		return mcpToolResult(h.mcpListTags()), nil
	case "add_bookmark":
		return mcpToolResult(h.mcpAddBookmark(r, body.Arguments)), nil
	case "update_bookmark":
		return mcpToolResult(h.mcpUpdateBookmark(r, body.Arguments)), nil
	case "move_bookmark":
		return mcpToolResult(h.mcpMoveBookmark(r, body.Arguments)), nil
	case "delete_bookmark":
		return mcpToolResult(h.mcpDeleteBookmark(r, body.Arguments)), nil
	case "create_category":
		return mcpToolResult(h.mcpCreateCategory(r, body.Arguments)), nil
	case "rename_category":
		return mcpToolResult(h.mcpRenameCategory(r, body.Arguments)), nil
	case "get_health_summary":
		return mcpToolResult(h.mcpHealthSummary(r)), nil
	case "list_health_issues":
		return mcpToolResult(h.mcpHealthIssues(r, body.Arguments)), nil
	case "list_inbox":
		return mcpToolResult(h.mcpListInbox(r, body.Arguments)), nil
	case "query_bookmarks":
		return mcpToolResult(h.mcpQueryBookmarks(r, body.Arguments)), nil
	case "get_stats":
		return mcpToolResult(h.mcpGetStats(r, body.Arguments)), nil
	case "get_bookmark_history":
		return mcpToolResult(h.mcpBookmarkHistory(r, body.Arguments)), nil
	case "query_containers":
		return mcpToolResult(h.mcpQueryContainers(r, body.Arguments)), nil
	case "service_get":
		return mcpToolResult(h.mcpServiceGet(r, body.Arguments)), nil
	case "get_app_status":
		return mcpToolResult(h.mcpAppStatus()), nil
	case "get_settings_overview":
		return mcpToolResult(h.mcpSettingsOverview()), nil
	case "list_containers":
		return mcpToolResult(h.mcpListContainers(r, body.Arguments)), nil
	case "get_container":
		return mcpToolResult(h.mcpGetContainer(r, body.Arguments)), nil
	case "get_container_logs":
		return mcpToolResult(h.mcpContainerLogs(r, body.Arguments)), nil
	case "container_action":
		return mcpToolResult(h.mcpContainerAction(r, body.Arguments)), nil
	case "run_network_test":
		return mcpToolResult(h.mcpRunNetworkTest(r, body.Arguments)), nil
	case "list_net_checks":
		return mcpToolResult(h.mcpListNetChecks(r, body.Arguments)), nil
	case "get_net_check":
		return mcpToolResult(h.mcpGetNetCheck(r, body.Arguments)), nil
	case "set_net_check":
		return mcpToolResult(h.mcpSetNetCheck(r, body.Arguments)), nil
	case "delete_net_check":
		return mcpToolResult(h.mcpDeleteNetCheck(r, body.Arguments)), nil
	}
	return nil, &jsonRPCError{Code: jsonRPCInvalidParams, Message: "Unknown tool: " + body.Name}
}

/*
mcpToolResult wraps an answer the way the protocol expects.

Both forms are filled: structuredContent for a client that can read JSON, and
the same JSON as text for one that cannot. Sending only the structured form
leaves the older clients with an empty message rather than an error, which is
the worst of the three outcomes.

A tool that refused sets isError, rather than returning an RPC error: the
distinction is that the call worked and the tool said no, which is something
the model can act on instead of a transport failure it can only retry.
*/
func mcpToolResult(payload map[string]any) map[string]any {
	encoded, err := json.Marshal(payload)
	if err != nil {
		encoded = []byte(`{"error":"could not encode the result"}`)
	}
	result := map[string]any{
		"content":           []map[string]any{{"type": "text", "text": string(encoded)}},
		"structuredContent": payload,
	}
	if _, refused := payload["error"]; refused {
		result["isError"] = true
	}
	return result
}

// mcpArgs reads a read tool's arguments, or says why not. Go skips a field of
// the wrong type and keeps the rest, so a filter sent as a list disappeared and
// the answer was about every bookmark.
func mcpArgs(args json.RawMessage, into any) map[string]any {
	if trimmed := bytes.TrimSpace(args); len(trimmed) == 0 || string(trimmed) == "null" {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(args))
	dec.DisallowUnknownFields()
	if err := dec.Decode(into); err != nil {
		return map[string]any{"error": "Could not read the arguments: " + err.Error()}
	}
	return nil
}

func (h *Handlers) mcpSearchBookmarks(args json.RawMessage) map[string]any {
	var body struct {
		Query string `json:"query"`
		Tag   string `json:"tag"`
		Limit int    `json:"limit"`
	}
	if bad := mcpArgs(args, &body); bad != nil {
		return bad
	}

	limit := clampLimit(body.Limit, mcpSearchDefaultLimit, mcpSearchMaxLimit)

	// Every word has to appear somewhere in the bookmark. Matching any word
	// instead would make a two-word search broader than a one-word search,
	// which is the opposite of what typing a second word means.
	words, filters := splitSearchFilters(body.Query)
	for _, f := range filters {
		if word, bad := f.unknownAge(); bad {
			return map[string]any{"error": fmt.Sprintf("%s:%s is not a period. Use today, week, month, never, or one such as <7d or >3m.", f.key, word)}
		}
	}
	tag := strings.ToLower(strings.TrimSpace(body.Tag))
	now := time.Now()

	matches := []map[string]any{}
	total := 0
	for _, bm := range h.store.GetAllBookmarks() {
		if tag != "" && !bookmarkHasTag(bm, tag) {
			continue
		}
		if !bookmarkMatchesWords(bm, words) || !bookmarkMatchesFilters(bm, filters, now) {
			continue
		}
		total++
		if len(matches) < limit {
			matches = append(matches, h.mcpBookmarkSummary(bm))
		}
	}
	out := map[string]any{"bookmarks": matches, "total": total}
	if total > len(matches) {
		// Said out loud rather than left to be inferred from the count: a model
		// that does not know it was cut off will answer "there are 20" when
		// there are 300.
		out["truncated"] = true
	}
	return out
}

func bookmarkHasTag(bm Bookmark, tag string) bool {
	for _, t := range bm.Tags {
		if strings.ToLower(strings.TrimSpace(t)) == tag {
			return true
		}
	}
	return false
}

func bookmarkMatchesWords(bm Bookmark, words []string) bool {
	if len(words) == 0 {
		return true
	}
	haystack := strings.ToLower(strings.Join([]string{
		bm.Name, bm.URL, bm.Note, strings.Join(bm.Tags, " "),
	}, " "))
	for _, word := range words {
		if !strings.Contains(haystack, word) {
			return false
		}
	}
	return true
}

// mcpBookmarkSummary is a bookmark as a model should see it: the page and
// category by name rather than by id, because an id means nothing to a reader
// who cannot look it up, and everything internal left out.
func (h *Handlers) mcpBookmarkSummary(bm Bookmark) map[string]any {
	out := map[string]any{
		"name": strings.TrimSpace(bm.Name),
		"url":  strings.TrimSpace(bm.URL),
		"page": pageNameForID(h.store, bm.PageID),
	}
	if bm.PageID != 0 {
		out["pageId"] = bm.PageID
	}
	if name := categoryNameForID(h.store, bm.PageID, bm.Category); name != "" {
		out["category"] = name
	}
	if len(bm.Tags) > 0 {
		out["tags"] = bm.Tags
	}
	if note := strings.TrimSpace(bm.Note); note != "" {
		out["note"] = note
	}
	return out
}

func (h *Handlers) mcpGetBookmark(r *http.Request, args json.RawMessage) map[string]any {
	var body struct {
		URL string `json:"url"`
	}
	if bad := mcpArgs(args, &body); bad != nil {
		return bad
	}

	key := canonicalBookmarkURLKey(body.URL)
	if key == "" {
		return map[string]any{"error": "A URL is required."}
	}
	found := findBookmarkByURLKey(h.store, key)
	if found == nil {
		return map[string]any{"error": "No bookmark with that URL."}
	}

	out := h.mcpBookmarkSummary(*found)
	// The fields a search result leaves out, because they are what somebody
	// asks about one bookmark: when it arrived, when it was last used, and
	// whether it still answers.
	if found.CreatedAt > 0 {
		out["createdAt"] = found.CreatedAt
	}
	if found.LastOpened > 0 {
		out["lastOpened"] = found.LastOpened
	}
	if found.OpenCount > 0 {
		out["openCount"] = found.OpenCount
	}
	if found.LastChecked > 0 {
		out["lastChecked"] = found.LastChecked
		out["reachable"] = found.LastError == ""
		if found.LastError != "" {
			// The kind of failure only: the raw text can quote an expectation
			// or repeat the failing address with its query string.
			out["lastError"] = mcpSafeErrorLabel("", found.LastError)
		}
	}
	h.mcpAddBookmarkBlocks(r, *found, out)
	return out
}

// mcpAddBookmarkBlocks adds the blocks query_bookmarks lists, each only while
// its group is on: the tool is always offered, so the switch is kept here.
func (h *Handlers) mcpAddBookmarkBlocks(r *http.Request, bm Bookmark, out map[string]any) {
	settings := h.store.GetSettings()
	d, failure := h.mcpLoadBookmarkData(r, settings.MCPHealthInbox, settings.MCPContainersRead)
	if failure != nil {
		out["usage"] = mcpUsageBlock(bm)
		return
	}
	at := -1
	for i, b := range d.bookmarks {
		if b.PageID == bm.PageID && b.URL == bm.URL {
			at = i
			break
		}
	}
	out["usage"] = mcpUsageBlock(bm)
	if at < 0 {
		return
	}
	if settings.MCPHealthInbox {
		out["health"] = mcpHealthBlock(d.issues[at])
		out["monitoring"] = h.mcpMonitoringBlock(d, bm, d.issues[at])
	}
	if settings.MCPContainersRead {
		out["container"] = d.containerBlock(bm)
		if len(d.notes) > 0 {
			out["notes"] = d.notes
		}
	}
}

func (h *Handlers) mcpListPages() map[string]any {
	pages := []map[string]any{}
	for _, page := range h.store.GetPages() {
		categories := []map[string]any{}
		for _, c := range h.store.GetCategoriesByPage(page.ID) {
			categories = append(categories, map[string]any{"id": c.ID, "name": c.Name})
		}
		pages = append(pages, map[string]any{"id": page.ID, "name": page.Name, "categories": categories})
	}
	return map[string]any{"pages": pages}
}

func (h *Handlers) mcpListTags() map[string]any {
	counts := map[string]int{}
	for _, bm := range h.store.GetAllBookmarks() {
		for _, raw := range bm.Tags {
			if tag := strings.TrimSpace(raw); tag != "" {
				counts[tag]++
			}
		}
	}
	names := make([]string, 0, len(counts))
	for tag := range counts {
		names = append(names, tag)
	}
	// Commonest first: the tags that organise this collection are the ones a
	// model should reach for, and an alphabetical list buries them.
	sort.Slice(names, func(i, j int) bool {
		if counts[names[i]] != counts[names[j]] {
			return counts[names[i]] > counts[names[j]]
		}
		return names[i] < names[j]
	})
	tags := make([]map[string]any, 0, len(names))
	for _, tag := range names {
		tags = append(tags, map[string]any{"tag": tag, "count": counts[tag]})
	}
	return map[string]any{"tags": tags}
}

/*
mcpAddBookmark delegates to the handler the browser posts to.

Everything that makes a saved bookmark correct lives there: the URL validation,
the cross-page duplicate check that answers with where the link already is, the
activity log entry and the outgoing webhook. A second write path would be a
second place to forget all four, and it would be forgotten in the one that
nobody watches.
*/
func (h *Handlers) mcpAddBookmark(r *http.Request, args json.RawMessage) map[string]any {
	var body struct {
		URL      string   `json:"url"`
		Name     string   `json:"name"`
		Page     int      `json:"page"`
		Category string   `json:"category"`
		Tags     []string `json:"tags"`
		Note     string   `json:"note"`
	}
	if err := json.Unmarshal(args, &body); err != nil {
		return map[string]any{"error": "Could not read the arguments."}
	}
	if strings.TrimSpace(body.URL) == "" {
		return map[string]any{"error": "A URL is required."}
	}

	page := body.Page
	if page == 0 {
		pages := h.store.GetPages()
		if len(pages) == 0 {
			return map[string]any{"error": "This install has no pages to file a bookmark on."}
		}
		page = pages[0].ID
	}
	name := strings.TrimSpace(body.Name)
	if name == "" {
		// The host, which is what the browser's own add form falls back to.
		if parsed, err := url.Parse(strings.TrimSpace(body.URL)); err == nil {
			name = parsed.Hostname()
		}
	}

	recorder, err := h.mcpInner(r, http.MethodPost, "/api/bookmarks/add", map[string]any{
		"page": page,
		"bookmark": map[string]any{
			"name": name, "url": strings.TrimSpace(body.URL),
			"category": strings.TrimSpace(body.Category),
			"tags":     body.Tags, "note": strings.TrimSpace(body.Note),
		},
	}, nil, h.AddBookmark)
	if err != nil {
		return map[string]any{"error": "Could not build the request."}
	}
	if recorder.status >= 400 {
		return mcpErrorFrom(recorder)
	}
	return map[string]any{
		"added": true,
		"name":  name,
		"url":   strings.TrimSpace(body.URL),
		"page":  pageNameForID(h.store, page),
	}
}

func firstString(value any, fallback string) string {
	if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
		return s
	}
	return fallback
}

// bufferedResponse collects what a handler writes so it can be read back
// instead of sent. Enough of http.ResponseWriter for a handler that writes a
// status, some headers and a body, which is all of them here.
type bufferedResponse struct {
	header http.Header
	body   bytes.Buffer
	status int
}

func (b *bufferedResponse) Header() http.Header { return b.header }

func (b *bufferedResponse) Write(p []byte) (int, error) {
	if b.status == 0 {
		b.status = http.StatusOK
	}
	return b.body.Write(p)
}

func (b *bufferedResponse) WriteHeader(status int) {
	if b.status == 0 {
		b.status = status
	}
}

/*
mcpOriginAllowed keeps a web page from talking to this endpoint.

A browser sends Origin on every cross-site POST and will make that POST to
localhost without asking anyone, so a local server that answers is one visited
page away from being read by whoever wrote it. A client that is not a browser
sends no Origin at all, and that is the normal case here -- so an absent header
passes and a present one has to match the host being posted to.
*/
func mcpOriginAllowed(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Host == "" {
		return false
	}
	// Compared on host and port, ignoring scheme: an install behind a proxy is
	// reached over https while the server itself speaks http, and refusing that
	// would refuse the dashboard's own page.
	originHost, originPort := splitHostPortLoose(parsed.Host)
	requestHost, requestPort := splitHostPortLoose(requestHostHeader(r))
	if !strings.EqualFold(originHost, requestHost) {
		return false
	}
	return originPort == requestPort || originPort == "" || requestPort == ""
}

func requestHostHeader(r *http.Request) string {
	if forwarded := strings.TrimSpace(r.Header.Get("X-Forwarded-Host")); forwarded != "" {
		if first, _, ok := strings.Cut(forwarded, ","); ok {
			return strings.TrimSpace(first)
		}
		return forwarded
	}
	return r.Host
}

func splitHostPortLoose(hostport string) (host, port string) {
	if h, p, err := net.SplitHostPort(hostport); err == nil {
		return h, p
	}
	return hostport, ""
}
