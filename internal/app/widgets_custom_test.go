package app

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

/*
A path either names something or it does not.

Deliberately not a query language: one that silently matched several things
would make a wrong figure look right, and a tile has no room to say which of
three matches it drew.
*/
func TestCustomWidgetPathWalking(t *testing.T) {
	var document any
	if err := json.Unmarshal([]byte(`{
		"photos": 4210,
		"server": {"disk": [{"used": 91, "label": "ssd"}, {"used": 12}]},
		"empty": null
	}`), &document); err != nil {
		t.Fatal(err)
	}

	for path, want := range map[string]any{
		"photos":               float64(4210),
		"server.disk[0].used":  float64(91),
		"server.disk[1].used":  float64(12),
		"server.disk[0].label": "ssd",
	} {
		got, ok := customWidgetLookup(document, path)
		if !ok || got != want {
			t.Errorf("%s = %v (%v), want %v", path, got, ok, want)
		}
	}

	// Not found is an answer, and one the tile shows rather than hides.
	for _, path := range []string{"missing", "server.disk[9].used", "photos.nested", "server.disk[x]"} {
		if _, ok := customWidgetLookup(document, path); ok {
			t.Errorf("%s reported a value it does not have", path)
		}
	}
}

// Eight formats, each answering a question a service's numbers actually raise.
func TestCustomWidgetFormatting(t *testing.T) {
	cases := []struct {
		raw          any
		format, want string
	}{
		{float64(4210), "count", "4 210"},
		{float64(1536), "bytes", "1.5 KB"},
		// Each format says its scale: a share is 0..1, a percentage 0..100.
		// 0.8% as 0.8 read as a share was the 80% this replaced.
		{float64(0.42), "share", "42%"},
		{float64(87), "percent", "87%"},
		{float64(0.8), "percent", "0.8%"},
		// The old guess, kept for fields saved before the choice.
		{float64(0.42), "percentAuto", "42%"},
		{float64(87), "percentAuto", "87%"},
		{float64(3600), "duration", "1h"},
		{float64(90), "duration", "1m"},
		// Seconds in, whole milliseconds out — AdGuard reports 0.0051589999999999995.
		{float64(0.0051589999999999995), "ms", "5"},
		{float64(1.25), "ms", "1 250"},
		{"hello", "text", "hello"},
		// A line speed, in the units a line is sold in. These are Speedtest
		// Tracker's own numbers for a gigabit connection: the reader is holding
		// them against the "1 Gbps" on their contract, so bits and steps of
		// 1000 are what make the two comparable at a glance.
		{float64(1046085072), "rate", "1.046 Gbps"},
		{float64(1035033264), "rate", "1.035 Gbps"},
		// Three decimals, because this week against last week is the whole
		// point and one decimal rounds both readings to 1.0.
		{float64(1038000000), "rate", "1.038 Gbps"},
		// Trailing zeroes stay, so the figure does not change width as it moves.
		{float64(1000000000), "rate", "1.000 Gbps"},
		// A slower line scales down on its own rather than reading 0.094 Gbps.
		{float64(94000000), "rate", "94.000 Mbps"},
		// Under a kilobit there is nothing to scale, and decimals would be
		// noise on a number that is already whole.
		{float64(512), "rate", "512 bps"},
		// A negative figure -- a change, a difference -- scales on its
		// magnitude, the way it does with a decimals setting.
		{float64(-1536), "bytes", "-1.5 KB"},
		{float64(-94000000), "rate", "-94.000 Mbps"},
		// A value the format cannot read falls back to showing it, rather than
		// showing nothing: the reader can then see what arrived.
		{"not a number", "count", "not a number"},
	}
	for _, c := range cases {
		if got := formatCustomValue(c.raw, c.format, nil, "", " °C"); got != c.want {
			t.Errorf("%v as %s = %q, want %q", c.raw, c.format, got, c.want)
		}
	}
}

/*
A shape is presentation, and a meter is presentation with a precondition.

The precondition is the point: a bar draws a share of a whole, and only a
percentage carries its own whole. Asking for one over a count is asking the
widget to work out a denominator, which is the expression language it does not
have -- so the shape is dropped and the figure is written out instead.
*/
func TestCustomWidgetShapes(t *testing.T) {
	spec, err := customWidgetSpecFrom(map[string]any{
		"url": "http://service.test/stats",
		"fields": []any{
			map[string]any{"path": "cpu", "format": "percent", "shape": "meter", "tone": "bad"},
			map[string]any{"path": "queries", "format": "count", "shape": "meter"},
			map[string]any{"path": "name", "format": "text", "shape": "large"},
			map[string]any{"path": "other", "format": "count", "shape": "sideways"},
			map[string]any{"path": "toned", "format": "percent", "shape": "meter", "tone": "purple"},
		},
	})
	if err != nil {
		t.Fatalf("the config was refused: %v", err)
	}
	if len(spec.Fields) != 5 {
		t.Fatalf("got %d fields, want 5", len(spec.Fields))
	}
	if spec.Fields[0].Shape != "meter" || spec.Fields[0].Tone != "bad" {
		t.Errorf("a meter over a percentage was not kept: %+v", spec.Fields[0])
	}
	// The two that must not survive, each for its own reason.
	if spec.Fields[1].Shape != "" {
		t.Errorf("a meter over a count was kept: %q", spec.Fields[1].Shape)
	}
	if spec.Fields[3].Shape != "" {
		t.Errorf("a shape nobody offers was kept: %q", spec.Fields[3].Shape)
	}
	if spec.Fields[4].Tone != "" {
		t.Errorf("a tone nobody offers was kept: %q", spec.Fields[4].Tone)
	}
	// And the one that is simply allowed.
	if spec.Fields[2].Shape != "large" {
		t.Errorf("large was not kept: %q", spec.Fields[2].Shape)
	}
}

// A bar's fill, from either of the two ways a service states a percentage,
// under the old guess a field saved before the scale choice keeps.
func TestCustomWidgetMeterShare(t *testing.T) {
	cases := []struct {
		raw  float64
		want float64
	}{
		{0.42, 0.42},
		{42, 0.42},
		{0, 0},
		{100, 1},
		// Past the end at both ends: true of the service, not drawable as a bar.
		{104, 1},
		{-5, 0},
	}
	for _, c := range cases {
		if got := meterShare(c.raw, "percentAuto"); math.Abs(got-c.want) > 0.0001 {
			t.Errorf("meterShare(%v) = %v, want %v", c.raw, got, c.want)
		}
	}
}

/*
The route takes a widget id, never a URL.

That is the whole safety story: the address comes from what this install stored,
so the endpoint cannot be talked into fetching something by asking it to.
*/
func TestCustomWidgetFetchesOnlyWhatWasStored(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)

	asked := 0
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"photos": 4210, "usage": 1536}`))
	}))
	defer service.Close()

	widget := Widget{ID: "w_abc123", Type: WidgetTypeCustom, Title: "Immich", Config: map[string]any{
		"url": service.URL,
		"fields": []any{
			map[string]any{"path": "photos", "label": "photos", "format": "count"},
			map[string]any{"path": "usage", "label": "storage", "format": "bytes"},
		},
	}}
	spec, err := customWidgetSpecFrom(normalizeWidgetForTest(t, widget).Config)
	if err != nil {
		t.Fatal(err)
	}

	result := h.fetchCustomWidget(context.Background(), spec)
	if result.Error != "" {
		t.Fatalf("fetch failed: %s", result.Error)
	}
	if len(result.Values) != 2 {
		t.Fatalf("got %d values", len(result.Values))
	}
	if result.Values[0].Value != "4 210" || result.Values[1].Value != "1.5 KB" {
		t.Errorf("values = %q, %q", result.Values[0].Value, result.Values[1].Value)
	}
	if asked != 1 {
		t.Errorf("asked the service %d times for one draw", asked)
	}
}

// A path that stopped matching after an upstream change is worth saying: a
// blank row reads like a zero.
func TestCustomWidgetSaysWhenAPathFindsNothing(t *testing.T) {
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)

	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"photos": 1}`))
	}))
	defer service.Close()

	spec, err := customWidgetSpecFrom(map[string]any{
		"url":    service.URL,
		"fields": []any{map[string]any{"path": "videos", "label": "videos", "format": "count"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	result := h.fetchCustomWidget(context.Background(), spec)
	if len(result.Values) != 1 || !result.Values[0].Missing {
		t.Fatalf("a missing path was not reported: %+v", result.Values)
	}
}

/*
Where a widget may reach is the install's existing answer, not a new one.

validateHTTPURL against allowLocalBookmarks governs every other outbound
request, so a widget pointed at a LAN service works exactly when that setting
says it may -- rather than this feature deciding for itself.
*/
func TestCustomWidgetObeysTheAddressRules(t *testing.T) {
	h := newTestHandlers(t)
	// Local addresses off: the default for an install that never said otherwise.
	allowLocalForTest(t, h, false)

	for _, address := range []string{
		"http://169.254.169.254/latest/meta-data/",
		"http://127.0.0.1:9/",
		"http://localhost:8080/api/settings",
	} {
		spec, err := customWidgetSpecFrom(map[string]any{
			"url":    address,
			"fields": []any{map[string]any{"path": "x", "format": "text"}},
		})
		if err != nil {
			t.Fatal(err)
		}
		result := h.fetchCustomWidget(context.Background(), spec)
		if result.Error == "" {
			t.Errorf("%s was fetched with local addresses switched off", address)
		}
		/*
		 * And it says which kind of failure it is.
		 *
		 * The transport blocks these at dial time regardless, so the check
		 * ahead of it is not what makes them safe -- it is what makes them
		 * legible. Without it the tile reads "no answer from that address",
		 * which sends someone looking for an outage instead of at the setting
		 * that would allow it.
		 */
		if !strings.Contains(result.Error, "not allowed") {
			t.Errorf("%s failed as %q, want it named as a refused address", address, result.Error)
		}
	}
}

// The config is bounded on the way in, because it can also arrive by someone
// editing the file a widget is stored in.
func TestCustomWidgetConfigIsNarrowed(t *testing.T) {
	clean := sanitizeWidgetConfig(WidgetTypeCustom, map[string]any{
		"url":          "https://service.example/stats",
		"method":       "DELETE",
		"ttl":          5,
		"itemsPath":    "recent",
		"credentialId": "immich",
		"smuggled":     "value",
		"fields": []any{
			map[string]any{"path": "photos", "label": "photos", "format": "count"},
			map[string]any{"path": "", "label": "nameless"},
			map[string]any{"path": "x", "format": "invented"},
			"not an object",
		},
	})

	if _, present := clean["smuggled"]; present {
		t.Error("an undeclared key was stored")
	}
	// GET and POST only: anything else asks a dashboard tile to change something.
	if _, present := clean["method"]; present {
		t.Errorf("method = %v, want it dropped", clean["method"])
	}
	// Below the floor, so it is brought up to it: a dashboard on a wall still
	// cannot poll every five seconds, and the reader who asked for it gets the
	// closest thing allowed rather than silently getting the default back.
	if clean["ttl"] != customWidgetMinTTL {
		t.Errorf("ttl = %v, want %d", clean["ttl"], customWidgetMinTTL)
	}
	fields, _ := clean["fields"].([]any)
	if len(fields) != 2 {
		t.Fatalf("kept %d fields, want 2: %v", len(fields), fields)
	}
	second, _ := fields[1].(map[string]any)
	if second["format"] != "text" {
		t.Errorf("an invented format became %v, want text", second["format"])
	}
}

// An address that is not http(s) is refused rather than stored: a stored one
// reads as configured and fetches nothing.
func TestCustomWidgetRefusesAnAddressItCouldNeverFetch(t *testing.T) {
	for _, address := range []string{"file:///etc/passwd", "javascript:alert(1)", "not a url", ""} {
		clean := sanitizeWidgetConfig(WidgetTypeCustom, map[string]any{"url": address})
		if _, present := clean["url"]; present {
			t.Errorf("%q was stored as an address", address)
		}
	}
	clean := sanitizeWidgetConfig(WidgetTypeCustom, map[string]any{"url": "https://ok.example/x?a=1"})
	if clean["url"] != "https://ok.example/x?a=1" {
		t.Errorf("a good address was altered: %v", clean["url"])
	}
}

// A service that is down must not turn an open dashboard into a retry loop.
func TestCustomWidgetCachesPerWidget(t *testing.T) {
	now := time.Now()
	customWidgetStore("1:w_a", "f", CustomWidgetResult{Values: []CustomWidgetValue{{Value: "A"}}}, time.Minute, now)
	customWidgetStore("1:w_b", "f", CustomWidgetResult{Values: []CustomWidgetValue{{Value: "B"}}}, time.Minute, now)

	a, ok := customWidgetCached("1:w_a", "f", now.Add(time.Second))
	if !ok || a.Values[0].Value != "A" {
		t.Errorf("wrong entry served: %+v", a)
	}
	// Two widgets on one endpoint may ask at different rates; one must not be
	// served the other's answer.
	b, _ := customWidgetCached("1:w_b", "f", now.Add(time.Second))
	if b.Values[0].Value != "B" {
		t.Errorf("entries crossed: %+v", b)
	}
	if _, ok := customWidgetCached("1:w_a", "f", now.Add(2*time.Minute)); ok {
		t.Error("an expired entry was served")
	}
	customWidgetForget("1:w_a")
	if _, ok := customWidgetCached("1:w_a", "f", now.Add(time.Second)); ok {
		t.Error("a forgotten entry was still served")
	}
}

func normalizeWidgetForTest(t *testing.T, widget Widget) Widget {
	t.Helper()
	out, err := normalizeWidget(widget)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// The credential is named by the widget and never held by it.
func TestCustomWidgetSendsAStoredCredential(t *testing.T) {
	// The signing-in tests spend two outbound requests where this spends one,
	// and the limiter is one bucket for the whole binary -- so this starved
	// when they were added, in a way that named this test and blamed the
	// credential.
	freshOutboundBudget(t)
	h := newTestHandlers(t)
	allowLocalForTest(t, h, true)

	if err := saveHealthCredential("immich", HealthCredential{
		Label: "Immich", Headers: map[string]string{"X-Api-Key": "the-key"},
	}); err != nil {
		t.Fatal(err)
	}

	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Api-Key") != "the-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"photos": 7}`))
	}))
	defer service.Close()

	spec, err := customWidgetSpecFrom(map[string]any{
		"url":          service.URL,
		"credentialId": "immich",
		"fields":       []any{map[string]any{"path": "photos", "format": "count"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	result := h.fetchCustomWidget(context.Background(), spec)
	if result.Error != "" {
		t.Fatalf("the key was not sent: %s", result.Error)
	}
	if len(result.Values) != 1 || result.Values[0].Value != "7" {
		t.Errorf("values = %+v", result.Values)
	}
	// And the answer never carries the key back to whoever asked.
	encoded, _ := json.Marshal(result)
	if strings.Contains(string(encoded), "the-key") {
		t.Error("the credential reached the response")
	}
}

// allowLocalBookmarks is a stored setting rather than an environment variable,
// so a test that wants it has to say so through the store.
func allowLocalForTest(t *testing.T, h *Handlers, allow bool) {
	t.Helper()
	settings := h.store.GetSettings()
	settings.AllowLocalBookmarks = allow
	if err := h.store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
}

/*
A chosen number of decimals, on any format that carries a number.

SABnzbd is the case that asked for it: it reports mbleft as the string "0.00"
and diskspace1 as "3342.65", which arrive as text and so were shown exactly as
sent, however many digits that was.
*/
func TestFormattingToAChosenNumberOfDecimals(t *testing.T) {
	places := func(n int) *int { return &n }
	cases := []struct {
		raw          any
		format       string
		decimals     *int
		want, reason string
	}{
		// The figure is brought to the scale its unit names before the decimals
		// are counted -- appending "MB" to an unscaled byte count would be
		// wrong by a factor of a million.
		{float64(130760634), "bytes", places(2), "124.70 MB", "a size keeps its unit"},
		{float64(130760634), "bytes", places(0), "125 MB", "and rounds to whole"},
		{float64(1046085072), "rate", places(2), "1.05 Gbps", "a rate keeps its unit"},
		{0.4372, "share", places(1), "43.7%", "a share is read as a percentage first"},
		// A service that reports numbers as strings is the whole reason this
		// exists: text carries no unit, so it is the number and nothing else.
		{"3342.65", "text", places(1), "3342.7", "a numeric string rounds"},
		{"0.00", "text", places(2), "0.00", "and keeps the places asked for"},
		{float64(3.7), "count", places(0), "4", "a count rounds like anything else"},
		// Trailing zeroes stay: a figure that changes width as its digits land
		// reads as the value jumping about.
		{float64(1048576), "bytes", places(3), "1.000 MB", "trailing zeroes stay"},
		// Nothing chosen is the behaviour every widget had before this existed.
		{float64(1536), "bytes", nil, "1.5 KB", "no choice leaves the format alone"},
		// A value that is not a number cannot be rounded, and saying so beats
		// showing a zero that looks like a reading.
		{"paused", "text", places(2), "paused", "text that is not a number is left as it is"},
	}
	for _, c := range cases {
		if got := formatCustomValue(c.raw, c.format, c.decimals, "", " °C"); got != c.want {
			t.Errorf("%v as %s = %q, want %q (%s)", c.raw, c.format, got, c.want, c.reason)
		}
	}
}

// A stored config is not a trusted source: it can be hand-edited, and asking the
// formatter for four hundred digits should not be possible.
func TestDecimalsOutsideTheUsefulRangeAreIgnored(t *testing.T) {
	for _, raw := range []any{float64(-1), float64(7), float64(400), "two", nil, true} {
		if got := decimalsFrom(raw); got != nil {
			t.Errorf("decimalsFrom(%v) = %d, want nil", raw, *got)
		}
	}
	for _, raw := range []any{float64(0), float64(3), float64(6)} {
		if got := decimalsFrom(raw); got == nil {
			t.Errorf("decimalsFrom(%v) = nil, want the number", raw)
		}
	}
}

// The choice has to survive the round trip, or it is a setting that forgets.
func TestDecimalsSurviveReadingTheStoredConfig(t *testing.T) {
	spec, err := customWidgetSpecFrom(map[string]any{
		"url": "https://example.test/api",
		"fields": []any{
			map[string]any{"path": "a", "label": "with", "format": "text", "decimals": float64(2)},
			map[string]any{"path": "b", "label": "without", "format": "text"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(spec.Fields) != 2 {
		t.Fatalf("read %d fields, want 2", len(spec.Fields))
	}
	if spec.Fields[0].Decimals == nil || *spec.Fields[0].Decimals != 2 {
		t.Errorf("field 0 decimals = %v, want 2", spec.Fields[0].Decimals)
	}
	// Nothing chosen stays nothing chosen: zero would be a real choice.
	if spec.Fields[1].Decimals != nil {
		t.Errorf("field 1 decimals = %v, want nil", spec.Fields[1].Decimals)
	}
}

/*
Data is Size for a service that already did the arithmetic.

Size reads its input as bytes, which is right for most services and silently
wrong for the ones that count in their own units: SABnzbd reports mbleft as
"0.00" meaning megabytes and diskspace1 as "3342.67" meaning gigabytes, and read
as bytes those come out as "0 B" and "3.3 KB" -- wrong by three and six orders
of magnitude, and reasonable-looking at both.
*/
func TestDataFormatScalesFromTheUnitTheServiceCountsIn(t *testing.T) {
	places := func(n int) *int { return &n }
	cases := []struct {
		raw          any
		unit         string
		decimals     *int
		want, reason string
	}{
		// SABnzbd's own numbers, which is what this was built for.
		{"3342.67", "gb", nil, "3.3 TB", "gigabytes of free space read as terabytes"},
		{"0.00", "mb", nil, "0 B", "an empty queue is still zero"},
		{"1536", "mb", nil, "1.5 GB", "megabytes climb to gigabytes"},
		{"3342.67", "gb", places(2), "3.26 TB", "decimals apply on top of the unit"},
		// Bytes is the default, so a Data figure with no unit set behaves
		// exactly as Size always did.
		{float64(130760634), "", nil, "124.7 MB", "no unit means bytes"},
		{float64(130760634), "b", nil, "124.7 MB", "and so does b"},
		// A unit nobody recognises falls back to bytes rather than failing the
		// figure: a hand-edited config should not take the tile down.
		{float64(1024), "furlongs", nil, "1 KB", "an unknown unit reads as bytes"},
	}
	for _, c := range cases {
		if got := formatCustomValue(c.raw, "data", c.decimals, c.unit, " °C"); got != c.want {
			t.Errorf("%v as data in %q = %q, want %q (%s)", c.raw, c.unit, got, c.want, c.reason)
		}
	}
}

// The unit has to survive the round trip, or a Data figure silently reverts to
// reading bytes and is wrong by orders of magnitude.
func TestDataUnitSurvivesTheStoredConfig(t *testing.T) {
	spec, err := customWidgetSpecFrom(sanitizeWidgetConfig(WidgetTypeCustom, map[string]any{
		"url": "https://example.test/api",
		"fields": []any{
			map[string]any{"path": "a", "format": "data", "dataUnit": "gb"},
			map[string]any{"path": "b", "format": "data"},
			map[string]any{"path": "c", "format": "text", "dataUnit": "gb"},
		},
	}))
	if err != nil {
		t.Fatal(err)
	}
	if got := spec.Fields[0].DataUnit; got != "gb" {
		t.Errorf("field 0 unit = %q, want gb", got)
	}
	// Nothing chosen means bytes, which is what Size always assumed.
	if got := spec.Fields[1].DataUnit; got != "b" {
		t.Errorf("field 1 unit = %q, want b", got)
	}
	// A unit on a format that has no use for one says nothing about the figure,
	// so the sanitiser does not keep it.
	out := sanitizeWidgetConfig(WidgetTypeCustom, map[string]any{
		"url":    "https://example.test/api",
		"fields": []any{map[string]any{"path": "c", "format": "text", "dataUnit": "gb"}},
	})
	fields, _ := out["fields"].([]any)
	field, _ := fields[0].(map[string]any)
	if _, ok := field["dataUnit"]; ok {
		t.Error("a dataUnit was kept on a format that does not use one")
	}
}

/*
Try it says it asks the address "with whatever is in this panel", and the key
was the one thing it did not send: the payload carried a credentialId, which
names what is *stored*, so a widget being set up for the first time tested
itself anonymously. The service answered 401 -- indistinguishable from a wrong
key, which is the single conclusion this panel exists to rule out.
*/
func TestTryItSendsAKeyThatHasNotBeenSavedYet(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())

	var seen string
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Get("X-Api-Key")
		if seen == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"version":"2.5.2"}`))
	}))
	defer service.Close()

	freshOutboundBudget(t)
	h := NewHandlers(NewStore(), embeddedFiles)
	// The test service is on 127.0.0.1; reaching it is a stored setting.
	allowLocalForTest(t, h, true)
	body, _ := json.Marshal(map[string]any{
		"url":    service.URL,
		"fields": []any{map[string]any{"path": "version", "label": "version", "format": "text"}},
		// Nothing is stored for this widget: the key exists only on screen.
		"draftCredential": map[string]any{
			"headers": map[string]any{"X-Api-Key": "7bd851a0de71"},
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/widgets/custom/test", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	h.CustomWidgetTestHandler(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	if seen != "7bd851a0de71" {
		t.Errorf("the service saw %q, want the typed key", seen)
	}

	var answer CustomWidgetTest
	if err := json.NewDecoder(rec.Body).Decode(&answer); err != nil {
		t.Fatal(err)
	}
	if answer.Status != http.StatusOK {
		t.Errorf("the panel reported %d, want 200", answer.Status)
	}
	// The chip that says a sign-in went with it -- the difference between "the
	// key is wrong" and "no key was sent".
	if !answer.SignedIn {
		t.Error("the panel said nothing was signed in")
	}
}

// Asking is not saving, which is what the panel promises in so many words.
func TestTryItDoesNotStoreTheKeyItWasHandedToTry(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("NEXTDASH_DATA_DIR", dir)

	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"version":"2.5.2"}`))
	}))
	defer service.Close()

	freshOutboundBudget(t)
	h := NewHandlers(NewStore(), embeddedFiles)
	// The test service is on 127.0.0.1; reaching it is a stored setting.
	allowLocalForTest(t, h, true)
	body, _ := json.Marshal(map[string]any{
		"url":          service.URL,
		"credentialId": "widget:w_1",
		"fields":       []any{map[string]any{"path": "version", "label": "v", "format": "text"}},
		"draftCredential": map[string]any{
			"headers": map[string]any{"X-Api-Key": "not-to-be-written"},
		},
	})
	rec := httptest.NewRecorder()
	h.CustomWidgetTestHandler(rec, httptest.NewRequest(http.MethodPost, "/api/widgets/custom/test", bytes.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}

	if _, ok := lookupHealthCredential("widget:w_1"); ok {
		t.Error("trying a key filed it")
	}
	if data, err := os.ReadFile(healthCredentialFilePath()); err == nil {
		if strings.Contains(string(data), "not-to-be-written") {
			t.Error("the tried key reached the credential file")
		}
	}
}

// The draft goes through the same sanitiser a stored credential does, so this
// route is not a second, laxer way to put a header on a request.
func TestADraftCredentialIsSanitisedLikeAStoredOne(t *testing.T) {
	if got := draftCredentialFrom(map[string]any{
		"headers": map[string]any{"X-Api-Key\r\nInjected": "value"},
	}); got != nil {
		t.Errorf("a header that could split a request was accepted: %v", got.Headers)
	}
	if got := draftCredentialFrom(map[string]any{"headers": map[string]any{}}); got != nil {
		t.Error("an empty credential should read as nothing sent")
	}
	if got := draftCredentialFrom("not an object"); got != nil {
		t.Error("a non-object should read as nothing sent")
	}
	got := draftCredentialFrom(map[string]any{
		"query": map[string]any{"apikey": "abc"},
	})
	if got == nil || got.Query["apikey"] != "abc" {
		t.Errorf("a query credential did not survive: %v", got)
	}
}

/*
Power and temperature, the two readings a home automation tile is mostly made
of. Both were Text before, which shows whatever the sensor sent and leaves the
reader to know what it meant.
*/
func TestPowerScalesTheWayAMeterIsRead(t *testing.T) {
	cases := []struct {
		raw          any
		want, reason string
	}{
		{float64(450), "450 W", "a house drawing 450 watts reads in watts"},
		{float64(4500), "4.5 kW", "a solar peak climbs to kilowatts"},
		{float64(1250000), "1.25 MW", "and further, for anyone who needs it"},
		// A P1 meter reports a negative figure while exporting to the grid, and
		// the sign is the whole point of the reading. Scaling on the magnitude
		// is what keeps -1029 from staying in watts.
		{float64(-1029), "-1.03 kW", "exporting keeps its sign and still scales"},
		{float64(-450), "-450 W", "and a small export stays in watts"},
		// Thousands rather than 1024: a watt is an SI unit and a kilowatt is a
		// thousand of them.
		{float64(1000), "1 kW", "a thousand watts is one kilowatt exactly"},
		{float64(999), "999 W", "and 999 is not"},
		// A sensor reporting 0.0 means nothing is drawing, and a decimal says
		// nothing the whole number does not.
		{float64(0), "0 W", "nothing drawing reads as nothing"},
		{"162.0", "162 W", "a numeric string reads like a number"},
	}
	for _, c := range cases {
		if got := formatCustomValue(c.raw, "power", nil, "", " °C"); got != c.want {
			t.Errorf("%v as power = %q, want %q (%s)", c.raw, got, c.want, c.reason)
		}
	}
}

/*
Temperature carries the unit the reader already chose for the weather, and does
not convert.

A sensor reports in the unit its own system was set to -- Home Assistant
converts before it answers -- so converting again would be a second pass over a
number that was already right.
*/
func TestTemperatureCarriesTheUnitWithoutConverting(t *testing.T) {
	for _, c := range []struct {
		raw          any
		suffix, want string
	}{
		{float64(21.5), " °C", "21.5 °C"},
		{float64(21.5), " °F", "21.5 °F"},
		// A whole degree loses its trailing zero: 19.0 is 19.
		{"19.0", " °C", "19 °C"},
		{float64(-4), " °C", "-4 °C"},
		{float64(0), " °C", "0 °C"},
		// One decimal, because a sensor reporting 21.4999999 is a float, not a
		// reading of that precision.
		{21.44999999, " °C", "21.4 °C"},
	} {
		if got := formatCustomValue(c.raw, "temperature", nil, "", c.suffix); got != c.want {
			t.Errorf("%v as temperature%s = %q, want %q", c.raw, c.suffix, got, c.want)
		}
	}
}

// The unit comes from the weather setting, so the dashboard and the tile cannot
// disagree about which one the reader chose.
func TestTheTemperatureUnitFollowsTheWeatherSetting(t *testing.T) {
	h := newTestHandlers(t)

	settings := h.store.GetSettings()
	settings.WeatherUnit = "celsius"
	if err := h.store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if got := h.temperatureSuffix(); got != " °C" {
		t.Errorf("suffix = %q, want celsius", got)
	}

	settings.WeatherUnit = "fahrenheit"
	if err := h.store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if got := h.temperatureSuffix(); got != " °F" {
		t.Errorf("suffix = %q, want fahrenheit", got)
	}

	// Anything else is celsius, which is what the setting itself defaults to.
	settings.WeatherUnit = ""
	if err := h.store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	if got := h.temperatureSuffix(); got != " °C" {
		t.Errorf("suffix = %q, want celsius for an unset value", got)
	}
}

/*
A list that is keyed rather than ordered.

Home Assistant answers /api/states with every entity in one array, so naming one
by position means [150] -- an index that moves the moment a device is added,
leaving a tile quietly reading a different sensor. Matching on entity_id names
the thing itself.
*/
func TestAPathCanNameAListEntryByOneOfItsFields(t *testing.T) {
	var document any
	if err := json.Unmarshal([]byte(`[
		{"entity_id":"sensor.p1_meter_vermogen","state":"-1029",
		 "attributes":{"friendly_name":"P1 Meter Vermogen","unit_of_measurement":"W"}},
		{"entity_id":"sensor.power_production_now","state":"0",
		 "attributes":{"friendly_name":"Production"}},
		{"entity_id":"number.slaapkamer_temp","state":"19"}
	]`), &document); err != nil {
		t.Fatal(err)
	}

	for _, c := range []struct {
		path string
		want any
		ok   bool
	}{
		// An entity_id is itself dotted, which is what makes this worth having:
		// splitting the path on every dot tore the value in half and the match
		// silently found nothing.
		{"[entity_id=sensor.p1_meter_vermogen].state", "-1029", true},
		{"[entity_id=sensor.power_production_now].state", "0", true},
		{"[entity_id=number.slaapkamer_temp].state", "19", true},
		// The walk continues past the match, into whatever it named.
		{"[entity_id=sensor.p1_meter_vermogen].attributes.friendly_name", "P1 Meter Vermogen", true},
		{"[entity_id=sensor.p1_meter_vermogen].attributes.unit_of_measurement", "W", true},
		// A name that matches nothing is an answer the tile can show, the same
		// as any other path that found nothing.
		{"[entity_id=sensor.does_not_exist].state", nil, false},
		{"[entity_id=].state", nil, false},
		{"[=sensor.a].state", nil, false},
		// Positions still work, for the lists that are ordered.
		{"[0].entity_id", "sensor.p1_meter_vermogen", true},
		{"[2].state", "19", true},
		{"[9].state", nil, false},
	} {
		got, ok := customWidgetLookup(document, c.path)
		if ok != c.ok {
			t.Errorf("%s found = %v, want %v", c.path, ok, c.ok)
			continue
		}
		if ok && got != c.want {
			t.Errorf("%s = %v, want %v", c.path, got, c.want)
		}
	}
}

// A key whose value is a number in the document and text in the path is the
// same answer to the reader, so it is compared as text.
func TestAListMatchComparesValuesAsText(t *testing.T) {
	var document any
	if err := json.Unmarshal([]byte(`{"disks":[{"id":0,"used":10},{"id":1,"used":20}]}`), &document); err != nil {
		t.Fatal(err)
	}
	got, ok := customWidgetLookup(document, "disks[id=1].used")
	if !ok || got != float64(20) {
		t.Errorf("disks[id=1].used = %v (ok=%v), want 20", got, ok)
	}
}

// Brackets are the one place a dot is a character rather than a step.
func TestPathSplittingKeepsBracketsWhole(t *testing.T) {
	for _, c := range []struct {
		path string
		want []string
	}{
		{"a.b.c", []string{"a", "b", "c"}},
		{"[entity_id=sensor.a.b].state", []string{"[entity_id=sensor.a.b]", "state"}},
		{"rows[0].name", []string{"rows[0]", "name"}},
		{"a[x=1][y=2].b", []string{"a[x=1][y=2]", "b"}},
	} {
		got := splitCustomPath(c.path)
		if len(got) != len(c.want) {
			t.Errorf("%s split into %v, want %v", c.path, got, c.want)
			continue
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Errorf("%s split into %v, want %v", c.path, got, c.want)
				break
			}
		}
	}
}

/*
A list entry named the way its own service names it.

Home Assistant calls a thing "sensor.temperatuur_beneden_temperatuur" and
answers /api/states with every entity in one array. That name is what anyone
types, and it found nothing: an array has no keys, and the path was split on
every dot into "sensor" and the rest. The bracket form said the same thing in a
syntax nobody had been told about.
*/
func TestABareEntityNameFindsItsEntry(t *testing.T) {
	var document any
	if err := json.Unmarshal([]byte(`[
		{"entity_id":"sensor.temperatuur_beneden_temperatuur","state":"23.5",
		 "attributes":{"friendly_name":"Woonkamer"}},
		{"entity_id":"sensor.p1_meter_vermogen","state":"-1029"},
		{"id":"disk.one","used":42},
		{"name":"eth0","rx":7}
	]`), &document); err != nil {
		t.Fatal(err)
	}

	for _, c := range []struct {
		path   string
		want   any
		ok     bool
		reason string
	}{
		// The name on its own means the reading it carries, not the whole
		// object -- a tile has nowhere to put an object.
		{"sensor.temperatuur_beneden_temperatuur", "23.5", true, "a bare name reads its state"},
		{"sensor.temperatuur_beneden_temperatuur.state", "23.5", true, "and says so explicitly"},
		{"sensor.temperatuur_beneden_temperatuur.attributes.friendly_name", "Woonkamer", true,
			"the walk carries on into what was named"},
		{"sensor.p1_meter_vermogen", "-1029", true, "another entity, same rule"},
		// entity_id is Home Assistant's; id and name cover most of the rest.
		{"disk.one.used", float64(42), true, "an id names an entry too"},
		// The bracket form still works, and still means exactly one entry.
		{"[entity_id=sensor.p1_meter_vermogen].state", "-1029", true, "the explicit form is unchanged"},
		{"[0].state", "23.5", true, "and so is a position"},
		{"sensor.does_not_exist", nil, false, "a name that matches nothing finds nothing"},
	} {
		got, ok := customWidgetLookup(document, c.path)
		if ok != c.ok {
			t.Errorf("%s found = %v, want %v (%s)", c.path, ok, c.ok, c.reason)
			continue
		}
		if ok && got != c.want {
			t.Errorf("%s = %v, want %v (%s)", c.path, got, c.want, c.reason)
		}
	}
}

/*
An object document is left entirely alone.

This only ever runs against a list, so nothing that used to resolve against an
object can start resolving differently -- which is the whole risk of adding a
fallback to a path reader every widget shares.
*/
func TestTheBareNameFallbackDoesNotTouchObjects(t *testing.T) {
	var document any
	if err := json.Unmarshal([]byte(`{
		"server": {"disk": [{"used": 10}], "name": "one"},
		"sensor": {"temperatuur": {"state": "9"}}
	}`), &document); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		path string
		want any
	}{
		{"server.name", "one"},
		{"server.disk[0].used", float64(10)},
		{"sensor.temperatuur.state", "9"},
	} {
		got, ok := customWidgetLookup(document, c.path)
		if !ok || got != c.want {
			t.Errorf("%s = %v (ok=%v), want %v", c.path, got, ok, c.want)
		}
	}
	// And a name that never existed still does not.
	if _, ok := customWidgetLookup(document, "server.nope"); ok {
		t.Error("a missing key resolved")
	}
}

// The longest prefix wins, so a service with both "a" and "a.b" gives the more
// specific one rather than whichever happens to sit earlier in the list.
func TestTheLongestNameWins(t *testing.T) {
	var document any
	if err := json.Unmarshal([]byte(`[
		{"id":"a","state":"short"},
		{"id":"a.b","state":"long"}
	]`), &document); err != nil {
		t.Fatal(err)
	}
	if got, ok := customWidgetLookup(document, "a.b"); !ok || got != "long" {
		t.Errorf("a.b = %v (ok=%v), want the longer name", got, ok)
	}
	if got, ok := customWidgetLookup(document, "a.b.state"); !ok || got != "long" {
		t.Errorf("a.b.state = %v (ok=%v), want the longer name", got, ok)
	}
}

// A custom widget saved before the scale choice keeps the old reading: its
// "percent" fields become "percentAuto", once.
func TestCustomPercentFieldsKeepTheOldReading(t *testing.T) {
	t.Setenv("NEXTDASH_DATA_DIR", t.TempDir())
	t.Chdir(t.TempDir())
	fs := NewStore().(*FileStore)
	widget := Widget{ID: "w1", Type: WidgetTypeCustom, Config: map[string]any{
		"url":    "https://pi.example/api",
		"fields": []any{map[string]any{"path": "ads", "format": "percent"}},
	}}
	if err := fs.SavePageBlocks(1, []Widget{widget}, []string{"w1"}); err != nil {
		t.Fatal(err)
	}
	// As an install updated from before the choice: the migration has not run.
	if raw, err := os.ReadFile(fs.settingsFile); err == nil {
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		delete(m, "customPercentGuessMigrated")
		out, _ := json.Marshal(m)
		_ = os.WriteFile(fs.settingsFile, out, 0o644)
	}
	fs.migrateCustomPercentToGuess()
	widgets, _ := fs.GetPageBlocks(1)
	fields, _ := widgets[0].Config["fields"].([]any)
	if got := fields[0].(map[string]any)["format"]; got != "percentAuto" {
		t.Fatalf("format = %v, want percentAuto", got)
	}
}

// "NaN" and "Infinity" are not numbers a tile can show: NaN made the answer
// fail to encode, an empty 200 cached for the whole TTL.
func TestToFloatRefusesNaNAndInf(t *testing.T) {
	for _, in := range []string{"NaN", "Infinity", "-Inf"} {
		if _, ok := toFloat(in); ok {
			t.Errorf("%s read as a number", in)
		}
	}
}

// JSON numbers are float64: printed with fmt.Sprint a million read 1.234567e+06
// on the tile, and [id=1234567] matched nothing.
func TestLargeNumbersReadAsWritten(t *testing.T) {
	var doc any
	_ = json.Unmarshal([]byte(`{"rows":[{"id":1234567,"v":"yes"}]}`), &doc)
	if got, ok := customWidgetLookup(doc, "rows[id=1234567].v"); !ok || got != "yes" {
		t.Fatalf("match = %v %v", got, ok)
	}
	if got := jsonText(1234567.0); got != "1234567" {
		t.Fatalf("text = %q", got)
	}
}

// A list marshalled as null holds nothing: counted, it is 0, not "not in the
// answer".
func TestCountingNullIsZero(t *testing.T) {
	var doc any
	_ = json.Unmarshal([]byte(`{"data":null}`), &doc)
	for _, path := range []string{"data#", "data[status=down]#"} {
		if got, ok := customWidgetLookup(doc, path); !ok || got != 0.0 {
			t.Errorf("%s = %v %v, want 0", path, got, ok)
		}
	}
	if _, ok := customWidgetLookup(doc, "missing#"); ok {
		t.Error("a key that is not there counted as 0")
	}
}

// Places do not drop a temperature's unit or turn a duration or a date back
// into a raw number; a date written as text by PHP or as Unix seconds in a
// string is still a date.
func TestDecimalsKeepTheFormatsInWords(t *testing.T) {
	one := 1
	if got := formatCustomValue(21.5, "temperature", &one, "", " °C"); got != "21.5 °C" {
		t.Errorf("temperature = %q", got)
	}
	if got := formatCustomValue(86400.0, "duration", &one, "", " °C"); strings.Contains(got, "86400") {
		t.Errorf("duration = %q", got)
	}
	for _, raw := range []any{"2024-05-01 12:00:00", "1700000000"} {
		if _, ok := toTime(raw); !ok {
			t.Errorf("%v not read as a date", raw)
		}
	}
}

// A service with nothing to report sends null (SiteWatcher's success_percent
// without samples). That is no value, so a dash; the tile printed "<nil>".
func TestCustomWidgetNullIsMissing(t *testing.T) {
	var doc any
	_ = json.Unmarshal([]byte(`{"percent":null,"samples":0,"list":null}`), &doc)
	spec := customWidgetSpec{Fields: []customFieldSpec{
		{Path: "percent", Format: "percent", Shape: "meter"},
		{Path: "percent", Format: "text"},
		{Path: "samples", Format: "count"},
		{Path: "list#", Format: "count"},
	}}
	got := customWidgetFigures(customWidgetAnswer{Document: doc}, spec, time.Now(), "").Values
	for i, want := range []struct {
		value   string
		missing bool
	}{{"—", true}, {"—", true}, {"0", false}, {"0", false}} {
		if got[i].Value != want.value || got[i].Missing != want.missing {
			t.Errorf("field %d: got %q missing=%v, want %q missing=%v", i, got[i].Value, got[i].Missing, want.value, want.missing)
		}
	}
}
