package app

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

/*
The assistant's tool loop.

The model is offered the read-only MCP tools and tools of its own:
propose_changes, and search_docs and read_doc over the embedded manual. Read tools run in-process through mcpCallTool, the same path
an MCP client takes, with the request marked as the assistant's. Write tools are
never callable: the model can only propose them, the proposals are checked
against the tool's schema and switch, and the person applies them with a click.
*/

const (
	aiMaxRounds       = 8
	aiMaxCalls        = 20
	aiMaxOutputTokens = 2048
	aiToolResultMax   = 16 << 10 // bytes of the JSON text sent on
	aiHistoryTurns    = 20       // earlier messages sent along
)

// A var so the deadline test can shorten it.
var aiTurnDeadline = 120 * time.Second

const aiCutMarker = "…(cut)"

type aiProposal struct {
	ID          string          `json:"id"`
	Tool        string          `json:"tool"`
	Arguments   json.RawMessage `json:"arguments"`
	Reason      string          `json:"reason"`
	Destructive bool            `json:"destructive"`
	Status      string          `json:"status"` // pending, applying, applied, failed, skipped
	Error       string          `json:"error"`
	Result      string          `json:"result"`
}

type aiToolSummary struct {
	Name  string `json:"name"`
	Bytes int    `json:"bytes"`
}

type aiTurnEvent struct {
	Type  string `json:"type"` // "text" or "tool"
	Text  string `json:"text"`
	Group string `json:"group"`
}

type aiTurnResult struct {
	Text      string          `json:"text"`
	Tools     []aiToolSummary `json:"tools"`
	Proposals []aiProposal    `json:"proposals"`
	TokensIn  int             `json:"tokensIn"`
	TokensOut int             `json:"tokensOut"`
	Limit     string          `json:"limit"` // "", rounds, calls, deadline, length, refused, empty
}

const aiSystemFixedLine = "You can look things up with the tools. You cannot change anything yourself: to suggest a change, call propose_changes, and the person applies it with a click."

// aiSystemFunnelLines name the tools that count, so a model does not count a
// cut-off list, and say where a missing tool is switched on.
const aiSystemFunnelLines = "For counts, rankings, health and usage statistics, container links and the configuration, use query_bookmarks, query_containers, get_stats and get_settings_overview: " +
	"for counts use the `total`/`groups` fields, never count the returned list. " +
	"get_stats also has `inbox` and `trash` blocks; get_app_status gives the version, update, data size, status page, feeds and uptime; get_bookmark_history gives one bookmark's checks per day.\n" +
	"If a needed tool is not offered, say which switch under Config → AI Assistant → What it can see enables it (Health and Inbox: read, Containers: read or Settings overview: read)."

// aiSystemPrompt carries the date, the page names and the fixed line, and
// nothing else from the data: everything else the model has to look up.
func aiSystemPrompt(now time.Time, pages []Page) string {
	var names []string
	for _, p := range pages {
		if p.Hidden {
			continue
		}
		if name := strings.TrimSpace(p.Name); name != "" {
			names = append(names, name)
		}
	}
	var b strings.Builder
	b.WriteString("You are the assistant inside nextDash, a self-hosted dashboard of bookmarks.\n")
	b.WriteString("Today is " + now.Format("Monday 2006-01-02") + ".\n")
	if len(names) > 0 {
		b.WriteString("The pages are: " + strings.Join(names, ", ") + ".\n")
	}
	b.WriteString(aiSystemFixedLine + "\n")
	b.WriteString(aiSystemFunnelLines + "\n")
	b.WriteString(aiSystemDocsBlock())
	return b.String()
}

// aiSystemDocsBlock says what nextDash is, where its documentation is and how
// to link inside the app. It holds no user data.
func aiSystemDocsBlock() string {
	return "nextDash is a keyboard-first dashboard for bookmarks that also shows containers, widgets, health checks and more, and it ships with its own manual.\n" +
		"For any question about how nextDash works, what it can do or where a setting lives, call search_docs first, read the best hit with read_doc, and answer from what they return. " +
		"Do not invent features or menu paths. If the manual does not say, say so.\n" +
		"Answer in the language the person writes in. " +
		"Format for a narrow side panel. You may use Markdown: ### headings, **bold**, lists and `code`. " +
		"Group a long answer under short ### headings, one per group, and put a blank line between blocks. " +
		"For several items, write one list item each: the **name** first, then the details after a dash, short. " +
		"Use a table only for 3 or fewer short columns, and never put full URLs in one; put a URL in a list item as `code`. " +
		"Start with one sentence that answers the question, then the detail. Do not repeat the question.\n" +
		"To point to a place in the app, write a link whose target is a hash, for example [Config → Containers](#config/containers). " +
		"Valid targets: #config/<section> or #config/<section>/<tab>, where section is one of " + strings.Join(aiConfigSections, ", ") + ", and the dashboard pages #1, #2 and so on. " +
		"Only link to places you are sure exist. Any other link is shown as plain text."
}

const aiProposeChangesTool = "propose_changes"

// aiOfferedTools is every enabled read tool plus propose_changes, whose
// description names the write tools the switches currently allow.
func aiOfferedTools(s Settings) []aiToolSpec {
	var out []aiToolSpec
	var writes []string
	for _, def := range mcpToolDefinitions(s) {
		name, _ := def["name"].(string)
		if mcpToolIsWrite(def) {
			writes = append(writes, aiDescribeWriteTool(def))
			continue
		}
		desc, _ := def["description"].(string)
		schema, _ := def["inputSchema"].(map[string]any)
		out = append(out, aiToolSpec{Name: name, Description: desc, Schema: schema})
	}
	desc := "Suggest changes. Nothing changes until the person applies a change with a click, so describe each one plainly in reason. " +
		"Each change names one tool and gives that tool's arguments. The tools you can name now:\n" + strings.Join(writes, "\n")
	out = append(out, aiDocsToolSpecs()...)
	out = append(out, aiToolSpec{
		Name:        aiProposeChangesTool,
		Description: desc,
		Schema: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"changes": map[string]any{
					"type": "array",
					"items": map[string]any{
						"type": "object",
						"properties": map[string]any{
							"tool":      map[string]any{"type": "string", "description": "The tool that makes the change."},
							"arguments": map[string]any{"type": "object", "description": "That tool's arguments."},
							"reason":    map[string]any{"type": "string", "description": "Why, in one sentence for the person."},
						},
						"required": []string{"tool", "arguments", "reason"},
					},
				},
			},
			"required": []string{"changes"},
		},
	})
	return out
}

// aiDescribeWriteTool is one line for the propose_changes description: the
// name, what it does and its arguments, since the model cannot call it to
// find out.
func aiDescribeWriteTool(def map[string]any) string {
	name, _ := def["name"].(string)
	desc, _ := def["description"].(string)
	schema, _ := def["inputSchema"].(map[string]any)
	props, _ := schema["properties"].(map[string]any)
	required := map[string]bool{}
	for _, r := range aiStringList(schema["required"]) {
		required[r] = true
	}
	keys := make([]string, 0, len(props))
	for k := range props {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var args []string
	for _, k := range keys {
		prop, _ := props[k].(map[string]any)
		typ, _ := prop["type"].(string)
		arg := k + " (" + typ
		if required[k] {
			arg += ", required"
		}
		if allowed := aiStringList(prop["enum"]); len(allowed) > 0 {
			arg += ", one of " + strings.Join(allowed, "/")
		}
		args = append(args, arg+")")
	}
	return "- " + name + ": " + desc + " Arguments: " + strings.Join(args, ", ") + "."
}

var aiLimitLines = map[string]string{
	"rounds":   fmt.Sprintf("I stopped here: it took more than %d rounds of looking things up.", aiMaxRounds),
	"calls":    fmt.Sprintf("I stopped here: it took more than %d lookups.", aiMaxCalls),
	"deadline": "I stopped here: it took longer than two minutes.",
	"length":   "The answer stopped here: it reached the maximum length. Ask for the rest to go on.",
	"refused":  "The model declined to answer this. Asking it in another way may help.",
	"empty":    "The model gave no answer. Ask again, or pick another model under Config → AI Assistant.",
}

/*
aiRunTurn answers one question.

A provider error returns (aiTurnResult{}, err) and the caller saves nothing. A
cancelled context (the panel closed) returns the context's error rather than
the provider's "could not reach" copy, and the turn's own deadline running out
during a model call is the timeout kind. A limit reached between calls ends the
turn with what was said so far and a line saying why.
*/
func (h *Handlers) aiRunTurn(ctx context.Context, r *http.Request, p aiProvider, history []aiWireMessage, question string, emit func(aiTurnEvent)) (aiTurnResult, error) {
	ctx, cancel := context.WithTimeout(ctx, aiTurnDeadline)
	defer cancel()
	if emit == nil {
		emit = func(aiTurnEvent) {}
	}

	offered := aiOfferedTools(h.store.GetSettings())
	offeredSet := map[string]bool{}
	for _, t := range offered {
		offeredSet[t.Name] = true
	}
	req := aiChatRequest{
		System:    aiSystemPrompt(time.Now(), h.store.GetPages()),
		Messages:  append(aiTrimHistory(history), aiWireMessage{Role: "user", Text: question}),
		Tools:     offered,
		MaxTokens: aiMaxOutputTokens,
	}
	toolReq := aiAssistantRequest(r.WithContext(ctx))

	var res aiTurnResult
	var text strings.Builder
	calls := 0
	for round := 1; ; round++ {
		if err := ctx.Err(); err != nil {
			if errors.Is(err, context.Canceled) {
				return aiTurnResult{}, err
			}
			res.Limit = "deadline"
			break
		}
		roundStarted := false
		reply, err := p.Chat(ctx, req, func(delta string) {
			if delta == "" {
				return
			}
			if !roundStarted && text.Len() > 0 {
				text.WriteString("\n\n")
				emit(aiTurnEvent{Type: "text", Text: "\n\n"})
			}
			roundStarted = true
			text.WriteString(delta)
			emit(aiTurnEvent{Type: "text", Text: delta})
		})
		if err != nil {
			// The transport calls a cancelled request "unreachable"; the
			// context knows better.
			if ctxErr := ctx.Err(); ctxErr != nil {
				if errors.Is(ctxErr, context.Canceled) {
					return aiTurnResult{}, ctxErr
				}
				return aiTurnResult{}, &aiError{Kind: "timeout"}
			}
			return aiTurnResult{}, err
		}
		// A provider that answers without streaming still has its text kept.
		if !roundStarted && reply.Text != "" {
			if text.Len() > 0 {
				text.WriteString("\n\n")
			}
			text.WriteString(reply.Text)
		}
		res.TokensIn += reply.TokensIn
		res.TokensOut += reply.TokensOut
		if len(reply.ToolCalls) == 0 || reply.Refused {
			switch {
			case reply.Refused:
				res.Limit = "refused"
			case reply.Cut:
				res.Limit = "length"
			case strings.TrimSpace(text.String()) == "" && len(res.Proposals) == 0:
				res.Limit = "empty"
			}
			break
		}

		req.Messages = append(req.Messages, aiWireMessage{Role: "assistant", Text: reply.Text, ToolCalls: reply.ToolCalls})
		for _, call := range reply.ToolCalls {
			// A proposal is not a lookup: it never counts towards the limit,
			// so one made after the last lookup is still kept.
			if call.Name != aiProposeChangesTool {
				calls++
			}
			var out string
			switch {
			case call.Name == aiProposeChangesTool:
				accepted, told := h.aiCheckProposals(h.store.GetSettings(), call.Arguments)
				res.Proposals = append(res.Proposals, accepted...)
				out = aiJSONText(told)
			case calls > aiMaxCalls:
				res.Limit = "calls"
				out = aiJSONText(map[string]any{"error": "Too many lookups for one question."})
			case aiIsDocsTool(call.Name) && offeredSet[call.Name]:
				emit(aiTurnEvent{Type: "tool", Group: aiDocsGroup})
				out = aiCutText(aiRunDocsTool(call), aiToolResultMax)
				res.Tools = append(res.Tools, aiToolSummary{Name: call.Name, Bytes: len(out)})
			case !offeredSet[call.Name]:
				out = aiJSONText(map[string]any{"error": "Unknown tool: " + call.Name + ". Only the tools you were given can be called."})
			default:
				emit(aiTurnEvent{Type: "tool", Group: mcpToolGroup(call.Name)})
				out = h.aiRunTool(toolReq, call)
				res.Tools = append(res.Tools, aiToolSummary{Name: call.Name, Bytes: len(out)})
			}
			req.Messages = append(req.Messages, aiWireMessage{Role: "tool", ToolCallID: call.ID, Text: out})
		}
		if res.Limit != "" {
			break
		}
		if round >= aiMaxRounds {
			res.Limit = "rounds"
			break
		}
	}

	res.Text = text.String()
	if line := aiLimitLines[res.Limit]; line != "" {
		if res.Text != "" {
			res.Text += "\n\n"
		}
		res.Text += line
	}
	return res, nil
}

// aiRunTool runs one read tool through the MCP path and returns the text sent
// on to the model. A refusal (switch, token) goes on as-is and is not retried.
func (h *Handlers) aiRunTool(r *http.Request, call aiToolCall) string {
	args := call.Arguments
	if len(args) == 0 {
		args = json.RawMessage("{}")
	}
	params, _ := json.Marshal(map[string]any{"name": call.Name, "arguments": args})
	result, rpcErr := h.mcpCallTool(r, params)
	var out string
	if rpcErr != nil {
		out = aiJSONText(map[string]any{"error": rpcErr.Message})
	} else if content, ok := result["content"].([]map[string]any); ok && len(content) > 0 {
		out, _ = content[0]["text"].(string)
		if len(out) > aiToolResultMax {
			if payload, ok := result["structuredContent"].(map[string]any); ok {
				if fitted, ok := aiFitPayload(payload, aiToolResultMax); ok {
					return fitted
				}
			}
		}
	}
	return aiCutText(out, aiToolResultMax)
}

/*
aiFitPayload shortens the lists in an answer that is too long, rather than
cutting its text: JSON keys are written in alphabetical order, so a plain cut
of {"bookmarks":[...],"total":300} loses the total, which is the one figure a
count is read from.

Only the row lists are shortened, in a fixed order, and the trend after them;
groups, summary, totals and notes are never touched, because they are what
the answer counts with. A row list loses its tail (it is already sorted the
way it was asked for) and returned follows it; the trend and a log's lines are
oldest first, so they keep their newest. Any other shape gives up and is cut as
text.
*/
var aiFitRowLists = []string{"bookmarks", "containers", "issues", "items", "checks", "days"}

func aiFitPayload(payload map[string]any, max int) (string, bool) {
	work := make(map[string]any, len(payload)+1)
	for k, v := range payload {
		work[k] = v
	}
	work["shortened"] = "Some lists were shortened to fit; total, groups and summary still count everything."
	length := func(v any) int {
		switch list := v.(type) {
		case []map[string]any:
			return len(list)
		case []any:
			return len(list)
		case []string:
			return len(list)
		}
		return 0
	}
	keep := func(v any, n int, tail bool) any {
		switch list := v.(type) {
		case []map[string]any:
			if tail {
				return list[len(list)-n:]
			}
			return list[:n]
		case []any:
			if tail {
				return list[len(list)-n:]
			}
			return list[:n]
		case []string:
			if tail {
				return list[len(list)-n:]
			}
			return list[:n]
		}
		return v
	}
	order := append(append([]string{}, aiFitRowLists...), "trend", "lines")
	for i := 0; i < 64; i++ {
		text := aiJSONText(work)
		if len(text) <= max {
			return text, true
		}
		key := ""
		for _, k := range order {
			if length(work[k]) > 0 {
				key = k
				break
			}
		}
		if key == "" {
			return "", false
		}
		n := length(work[key]) / 2
		oldestFirst := key == "trend" || key == "lines"
		work[key] = keep(work[key], n, oldestFirst)
		if !oldestFirst {
			if _, ok := work["returned"]; ok {
				work["returned"] = n
			}
			if _, ok := work["truncated"]; ok {
				work["truncated"] = true
			}
		}
	}
	return "", false
}

// aiCutText keeps at most max bytes, on a character boundary, and says so.
func aiCutText(s string, max int) string {
	if len(s) <= max {
		return s
	}
	cut := max
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + aiCutMarker
}

func aiJSONText(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `{"error":"could not encode the result"}`
	}
	return string(b)
}

// aiTrimHistory keeps the last aiHistoryTurns messages, starting at a user
// message so a tool result never arrives without the call it answers.
func aiTrimHistory(history []aiWireMessage) []aiWireMessage {
	if len(history) > aiHistoryTurns {
		history = history[len(history)-aiHistoryTurns:]
	}
	for len(history) > 0 && history[0].Role != "user" {
		history = history[1:]
	}
	return append([]aiWireMessage(nil), history...)
}

/*
aiCheckProposals checks what the model proposed and keeps the valid changes as
pending proposals. Nothing the model says is trusted: the tool must be a write
tool (by its annotations), its group must be on, and the arguments must pass
the tool's own inputSchema. What was rejected, and why, is the tool result the
model gets back, once, so it can correct.
*/
func (h *Handlers) aiCheckProposals(s Settings, args json.RawMessage) (accepted []aiProposal, toolResult map[string]any) {
	rejected := []map[string]any{}
	var body struct {
		Changes []struct {
			Tool      string          `json:"tool"`
			Arguments json.RawMessage `json:"arguments"`
			Reason    string          `json:"reason"`
		} `json:"changes"`
	}
	if err := json.Unmarshal(args, &body); err != nil {
		rejected = append(rejected, map[string]any{"tool": aiProposeChangesTool, "reason": "the arguments must be an object with a changes list"})
		return nil, map[string]any{"stored": 0, "rejected": rejected}
	}
	// A call cut off by the output limit arrives as {}: say so, or nothing is
	// stored and nobody knows why.
	if len(body.Changes) == 0 {
		rejected = append(rejected, map[string]any{"tool": aiProposeChangesTool, "reason": "no changes arrived; a long list may have been cut off, so propose fewer changes at once"})
		return nil, map[string]any{"stored": 0, "rejected": rejected}
	}

	defs := map[string]map[string]any{}
	for _, def := range mcpAllToolDefinitions() {
		name, _ := def["name"].(string)
		defs[name] = def
	}
	for _, change := range body.Changes {
		def, known := defs[change.Tool]
		reason := ""
		switch {
		case !known:
			reason = "unknown tool"
		case !mcpToolIsWrite(def):
			reason = "not a change"
		case !mcpGroupEnabled(s, mcpToolGroup(change.Tool)):
			reason = "that group is switched off"
		default:
			schema, _ := def["inputSchema"].(map[string]any)
			if err := aiValidateArgs(schema, change.Arguments); err != nil {
				reason = err.Error()
			}
		}
		if reason != "" {
			rejected = append(rejected, map[string]any{"tool": change.Tool, "reason": reason})
			continue
		}
		arguments := change.Arguments
		if len(arguments) == 0 || string(arguments) == "null" {
			arguments = json.RawMessage("{}")
		}
		accepted = append(accepted, aiProposal{
			ID:          aiProposalID(),
			Tool:        change.Tool,
			Arguments:   arguments,
			Reason:      change.Reason,
			Destructive: mcpToolIsDestructive(change.Tool),
			Status:      "pending",
		})
	}
	return accepted, map[string]any{"stored": len(accepted), "rejected": rejected}
}

func aiProposalID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
