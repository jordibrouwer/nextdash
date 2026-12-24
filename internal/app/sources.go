package app

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

/*
The source register: where bookmarks come from, and what the last round did.

Cluster A is a dozen services that all answer the same three questions — what is
my token, what did I already import, and what happened last time I asked. Written
once per service that would be a dozen half-remembered shapes; written once here,
every later source is only a parser.

Modelled on feeds.json: one file in the data directory, one mutex, and per entry
what is known about the last round. The differences are deliberate.

A source may hold a token, which makes this the second file in nextDash to hold a
credential — settings.json has held the Pushover token since monitoring shipped.
That precedent is followed rather than improved on: stored as given, behind the
write token, never handed back to a browser. What is added is the part that
precedent got wrong — the file is 0600 rather than 0644, and it is deliberately
NOT in the backup allowlist.

That last one is a real trade. A restored install re-imports from scratch, which
costs one round against the API and produces duplicates the dedupe already knows
how to skip. The alternative is writing a personal access token into a ZIP that
gets copied to a NAS, mailed to a laptop and dropped in a Downloads folder. The
cursor is worth less than the token is dangerous, so the cursor is what is lost.
*/

const (
	// sourceMaxResultLen bounds the human-readable summary kept per source.
	// It is shown in the config UI verbatim; a source that wants to say more
	// than this is saying it to the wrong audience.
	sourceMaxResultLen = 200
	// sourceMaxCursorLen bounds an opaque cursor. Every cursor in cluster A is a
	// timestamp, an ETag or a page token; anything longer is a bug upstream, not
	// a cursor worth keeping.
	sourceMaxCursorLen = 512
)

// SourceState is one configured import source.
//
// Keyed in the file by an id the caller chooses — "github:stars" — so a reader
// with two accounts on the same service is a second entry rather than a schema
// change.
type SourceState struct {
	// Kind selects the importer. Ids are chosen by the caller and may carry an
	// account name; the kind is what the code dispatches on.
	Kind  string `json:"kind"`
	Label string `json:"label,omitempty"`
	// Token is a credential for the service, stored as given.
	//
	// Never serialised towards a browser: the API layer answers with hasToken
	// instead (see SourceStatus). Anything reading this file directly is already
	// past the write token and inside the data directory, where settings.json
	// sits with the Pushover token in it.
	Token string `json:"token,omitempty"`
	// Cursor is whatever the importer needs to resume — a timestamp, an ETag, a
	// page token. Opaque here on purpose: this file should not have to change
	// when a service changes how it paginates.
	Cursor string `json:"cursor,omitempty"`
	// TargetPage and TargetCategory are where imported bookmarks land.
	/*
	 * Handle is the account or address a source needs beside its token.
	 *
	 * A Hacker News name, a Mastodon instance, a YouTube channel -- things that
	 * are not secret and not a category, so neither Token nor TargetCategory is
	 * the right home. One field rather than one per service, because every one
	 * of them answers "whose items are these".
	 */
	Handle string `json:"handle,omitempty"`
	/*
	 * AsRows decides what a feed becomes.
	 *
	 * Some sources are a list of saved items -- each one is a bookmark. Others
	 * are a subscription: a YouTube channel is one thing the reader follows, and
	 * turning its rolling window into rows means new bookmarks appearing for
	 * ever. Both readings are defensible, so it is a setting rather than a
	 * decision made here.
	 */
	AsRows         bool   `json:"asRows,omitempty"`
	TargetPage     int    `json:"targetPage,omitempty"`
	TargetCategory string `json:"targetCategory,omitempty"`
	LastRun        int64  `json:"lastRun,omitempty"`
	// LastResult is the last round in one line — "34 new, 0 changed" — and
	// LastError is set instead when the round failed. Exactly one of the two is
	// meaningful, so a source that failed does not still show the summary of
	// the last time it worked.
	LastResult string `json:"lastResult,omitempty"`
	LastError  string `json:"lastError,omitempty"`
	Enabled    bool   `json:"enabled"`
	// Seen holds the addresses this source has imported, newest last and
	// bounded. A source without a cursor (Hacker News) checked only the target
	// page as it is now, so a favourite deleted or moved came back every run.
	Seen []string `json:"seen,omitempty"`
	// ForgottenHandle is the account Seen and Cursor belong to after a forget,
	// so setting up the same one again does not bring back deleted bookmarks.
	ForgottenHandle string `json:"forgottenHandle,omitempty"`
}

// SourceStateFile is the whole register on disk.
type SourceStateFile struct {
	Sources map[string]SourceState `json:"sources"`
}

// errInvalidSourceID rejects an id that could not be a map key or a URL segment.
var errInvalidSourceID = errors.New("invalid source id")

var sourceStateMu sync.Mutex

func sourceStateFilePath() string {
	return filepath.Join(ResolveDataDir(), "sources.json")
}

func readSourceStateFile() SourceStateFile {
	data, err := os.ReadFile(sourceStateFilePath())
	if err != nil {
		return SourceStateFile{Sources: map[string]SourceState{}}
	}
	var state SourceStateFile
	if err := json.Unmarshal(data, &state); err != nil || state.Sources == nil {
		return SourceStateFile{Sources: map[string]SourceState{}}
	}
	return state
}

// readSourceStateForWrite is the read before a save: a damaged or unreadable
// file is an error, so a save does not drop every other source and its token.
func readSourceStateForWrite() (SourceStateFile, error) {
	state := SourceStateFile{}
	if err := readJSONForWrite(sourceStateFilePath(), &state); err != nil {
		logWarn(logComponentSources, "sources.json could not be read and is left as it is: %v", err)
		return SourceStateFile{}, err
	}
	if state.Sources == nil {
		state.Sources = map[string]SourceState{}
	}
	return state, nil
}

// writeSourceStateFile persists the register with 0600.
//
// Not writeIndentJSONFile, which writes 0644: this file can hold a personal
// access token, and on a multi-user host 0644 means every account on the machine
// can read it. The atomic write helper underneath is the same one.
func writeSourceStateFile(state SourceStateFile) error {
	if state.Sources == nil {
		state.Sources = map[string]SourceState{}
	}
	data, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(sourceStateFilePath(), data, 0600)
}

// forgetSourceProgress is for a reset: what the sources imported is gone, so
// the next run starts from the beginning. The account and its token stay, as
// the other credentials do.
func forgetSourceProgress() {
	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()
	state, err := readSourceStateForWrite()
	if err != nil || len(state.Sources) == 0 {
		return
	}
	for id, source := range state.Sources {
		state.Sources[id] = SourceState{
			Kind: source.Kind, Label: source.Label, Token: source.Token,
			Handle: source.Handle, AsRows: source.AsRows, Enabled: source.Enabled,
		}
	}
	if err := writeSourceStateFile(state); err != nil {
		logWarn(logComponentSources, "the import progress could not be cleared: %v", err)
	}
}

func normalizeSourceID(raw string) string {
	id := strings.TrimSpace(raw)
	if len(id) > 128 {
		return ""
	}
	// A source id becomes a map key and travels through URLs; anything that
	// could be read as a path separator is refused rather than sanitised, so an
	// id always means exactly what it says.
	if id == "" || strings.ContainsAny(id, "/\\.\x00") {
		return ""
	}
	return id
}

// truncateForState caps a stored status string at max characters.
//
// Counted in runes, not bytes: a feed title or an error message from a foreign
// server is routinely multi-byte, and a byte-wise cut lands mid-character and
// stores a broken one.
func truncateForState(raw string, max int) string {
	return truncateRunes(strings.TrimSpace(raw), max)
}

// GetSource reads one entry.
func GetSource(id string) (SourceState, bool) {
	id = normalizeSourceID(id)
	if id == "" {
		return SourceState{}, false
	}
	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()
	source, ok := readSourceStateFile().Sources[id]
	return source, ok
}

// ListSources returns every entry, ordered by id so the config UI does not
// reshuffle itself between two reads of the same file.
func ListSources() []SourceStatus {
	sourceStateMu.Lock()
	state := readSourceStateFile()
	sourceStateMu.Unlock()

	ids := make([]string, 0, len(state.Sources))
	for id := range state.Sources {
		ids = append(ids, id)
	}
	sort.Strings(ids)

	out := make([]SourceStatus, 0, len(ids))
	for _, id := range ids {
		out = append(out, sourceStatusOf(id, state.Sources[id]))
	}
	return out
}

// SourceStatus is what a source looks like from outside the server.
//
// The token is reduced to a boolean here, and this is the only shape the API
// hands out. A settings page that could read a token back would put it in a
// response body, a browser cache and anything that logs one.
type SourceStatus struct {
	ID             string `json:"id"`
	Kind           string `json:"kind"`
	Label          string `json:"label,omitempty"`
	HasToken       bool   `json:"hasToken"`
	TargetPage     int    `json:"targetPage,omitempty"`
	TargetCategory string `json:"targetCategory,omitempty"`
	// Not secret, so unlike the token these travel back out: the panel has to
	// show which account it is pointed at.
	Handle     string `json:"handle,omitempty"`
	AsRows     bool   `json:"asRows,omitempty"`
	LastRun    int64  `json:"lastRun,omitempty"`
	LastResult string `json:"lastResult,omitempty"`
	LastError  string `json:"lastError,omitempty"`
	Enabled    bool   `json:"enabled"`
	// Seen holds the addresses this source has imported, newest last and
	// bounded. A source without a cursor (Hacker News) checked only the target
	// page as it is now, so a favourite deleted or moved came back every run.
	Seen []string `json:"seen,omitempty"`
}

func sourceStatusOf(id string, source SourceState) SourceStatus {
	return SourceStatus{
		ID:             id,
		Kind:           source.Kind,
		Label:          source.Label,
		HasToken:       strings.TrimSpace(source.Token) != "",
		TargetPage:     source.TargetPage,
		TargetCategory: source.TargetCategory,
		Handle:         source.Handle,
		AsRows:         source.AsRows,
		LastRun:        source.LastRun,
		LastResult:     source.LastResult,
		LastError:      source.LastError,
		Enabled:        source.Enabled,
	}
}

/*
SaveSource creates or updates one entry.

An empty token keeps the stored one rather than clearing it. That is what lets
the config UI submit the whole form back without ever having received the token:
the browser sends "" for a field it was never given, and the meaning of "" has to
be "unchanged" or every save would log the reader out of their own source.
Clearing is therefore its own operation, ClearSourceToken, which cannot happen by
accident.
*/
func SaveSource(id string, next SourceState) (SourceStatus, error) {
	id = normalizeSourceID(id)
	if id == "" {
		return SourceStatus{}, errInvalidSourceID
	}

	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()

	state, err := readSourceStateForWrite()
	if err != nil {
		return SourceStatus{}, err
	}
	existing := state.Sources[id]

	merged := existing
	merged.Kind = strings.TrimSpace(next.Kind)
	merged.Label = truncateForState(next.Label, sourceMaxResultLen)
	merged.TargetPage = next.TargetPage
	merged.TargetCategory = strings.TrimSpace(next.TargetCategory)
	merged.Handle = strings.TrimSpace(next.Handle)
	merged.AsRows = next.AsRows
	merged.Enabled = next.Enabled
	lastHandle := strings.TrimSpace(existing.Handle)
	if lastHandle == "" && merged.Handle != "" {
		lastHandle = existing.ForgottenHandle
		merged.ForgottenHandle = ""
	}
	// Another account or channel starts from the top: its older items are not
	// behind this one's position.
	if merged.Handle != lastHandle || merged.Kind != strings.TrimSpace(existing.Kind) {
		merged.Cursor = ""
		merged.Seen = nil
	}
	if token := strings.TrimSpace(next.Token); token != "" {
		// A changed token invalidates the cursor: it may be a different account,
		// and resuming someone else's import from this one's position would
		// silently skip everything older than the last round.
		if token != existing.Token {
			merged.Cursor = ""
		}
		merged.Token = token
	}

	state.Sources[id] = merged
	if err := writeSourceStateFile(state); err != nil {
		return SourceStatus{}, err
	}
	return sourceStatusOf(id, merged), nil
}

// sourceKindHasNoToken: these are set up by naming an account, nothing else.
func sourceKindHasNoToken(kind string) bool {
	return kind == "hackernews" || kind == "youtube"
}

// ClearSourceToken forgets the credential and the position behind it. For a
// source without a token it forgets the account and its settings instead, and
// keeps only what was already imported.
func ClearSourceToken(id string) error {
	id = normalizeSourceID(id)
	if id == "" {
		return errInvalidSourceID
	}
	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()
	state, err := readSourceStateForWrite()
	if err != nil {
		return err
	}
	source, ok := state.Sources[id]
	if !ok {
		return nil
	}
	if sourceKindHasNoToken(source.Kind) {
		forgotten := strings.TrimSpace(source.Handle)
		if forgotten == "" {
			forgotten = source.ForgottenHandle
		}
		state.Sources[id] = SourceState{
			Kind: source.Kind, Label: source.Label,
			Cursor: source.Cursor, Seen: source.Seen, ForgottenHandle: forgotten,
		}
		return writeSourceStateFile(state)
	}
	source.Token = ""
	// The cursor goes with it. Keeping a position for a credential that is gone
	// means the next token to arrive resumes mid-history.
	source.Cursor = ""
	source.Enabled = false
	state.Sources[id] = source
	return writeSourceStateFile(state)
}

// DeleteSource removes an entry entirely.
func DeleteSource(id string) error {
	id = normalizeSourceID(id)
	if id == "" {
		return errInvalidSourceID
	}
	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()
	state, err := readSourceStateForWrite()
	if err != nil {
		return err
	}
	if _, ok := state.Sources[id]; !ok {
		return nil
	}
	delete(state.Sources, id)
	return writeSourceStateFile(state)
}

/*
RecordSourceRun writes down what a round did.

Read-modify-write under the lock rather than taking a SourceState from the
caller: an importer holds its copy for the length of a network round trip, and
writing that copy back whole would undo a token the reader changed while it ran.
Only the four fields a round actually produces are touched.
*/
// sourceLabel is what to call a source in a sentence: its own name where it
// has one, its id otherwise.
func sourceLabel(source SourceState, id string) string {
	if label := strings.TrimSpace(source.Label); label != "" {
		return label
	}
	return id
}

// sourceRunOutcome keeps an empty summary from reading as a broken sentence.
func sourceRunOutcome(result string) string {
	if summary := strings.TrimSpace(result); summary != "" {
		return summary
	}
	return "nothing new"
}

func RecordSourceRun(id string, cursor string, result string, runErr error) {
	id = normalizeSourceID(id)
	if id == "" {
		return
	}
	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()
	state, err := readSourceStateForWrite()
	if err != nil {
		return
	}
	source, ok := state.Sources[id]
	if !ok {
		return
	}
	source.LastRun = time.Now().UnixMilli()
	if runErr != nil {
		logWarn(logComponentSources, "%s brought nothing in: %v", sourceLabel(source, id), runErr)
		if activityEnabled(activityCategorySources) {
			logActivity(activityCategorySources, "sources.run", map[string]any{
				"source": id,
				"error":  runErr.Error(),
			}, "")
		}
		source.LastError = truncateForState(runErr.Error(), sourceMaxResultLen)
		// The summary of the last successful round is cleared: a panel showing
		// "34 new" beside a failure reads as though the failure was harmless.
		source.LastResult = ""
		// The cursor is left exactly as it was. A failed round imported nothing,
		// so moving the position would skip whatever it failed to read.
		state.Sources[id] = source
		_ = writeSourceStateFile(state)
		return
	}
	logInfo(logComponentSources, "%s: %s", sourceLabel(source, id), sourceRunOutcome(result))
	if activityEnabled(activityCategorySources) {
		logActivity(activityCategorySources, "sources.run", map[string]any{
			"source": id,
			"result": result,
		}, "")
	}
	source.LastError = ""
	source.LastResult = truncateForState(result, sourceMaxResultLen)
	if cursor = truncateForState(cursor, sourceMaxCursorLen); cursor != "" {
		source.Cursor = cursor
	}
	state.Sources[id] = source
	_ = writeSourceStateFile(state)
}

// sourceSeenMax bounds Seen: enough for any list a source re-reads in full,
// small enough that sources.json stays a settings file.
const sourceSeenMax = 1000

// RecordSourceSeen adds the addresses a round imported to the source's Seen.
func RecordSourceSeen(id string, keys []string) {
	id = normalizeSourceID(id)
	if id == "" || len(keys) == 0 {
		return
	}
	sourceStateMu.Lock()
	defer sourceStateMu.Unlock()
	state, err := readSourceStateForWrite()
	if err != nil {
		return
	}
	source, ok := state.Sources[id]
	if !ok {
		return
	}
	known := make(map[string]bool, len(source.Seen))
	for _, k := range source.Seen {
		known[k] = true
	}
	for _, k := range keys {
		if k != "" && !known[k] {
			source.Seen = append(source.Seen, k)
			known[k] = true
		}
	}
	if over := len(source.Seen) - sourceSeenMax; over > 0 {
		source.Seen = append([]string(nil), source.Seen[over:]...)
	}
	state.Sources[id] = source
	_ = writeSourceStateFile(state)
}

// withoutSeenRows drops the rows a source has imported before.
func withoutSeenRows(rows []ImportedRow, seen []string) []ImportedRow {
	if len(seen) == 0 {
		return rows
	}
	known := make(map[string]bool, len(seen))
	for _, k := range seen {
		known[k] = true
	}
	out := rows[:0:0]
	for _, row := range rows {
		if !known[canonicalBookmarkURLKey(row.URL)] {
			out = append(out, row)
		}
	}
	return out
}
