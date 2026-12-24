package app

import (
	"testing"
	"time"
)

// The disks and sensors are read once a minute and repeated on the beats
// between: a repeat is not a second reading.
func TestOneSpikeRepeatedIsNoIncident(t *testing.T) {
	hs := newGlancesHost("r7")
	hs.incidentsReset()
	hot := glancesObservation{Kind: "temp", Subject: "Package", Value: 99, Bad: true}
	again := hot
	again.Repeated = true
	now := time.Now().UnixMilli()
	events := hs.observe(now, []glancesObservation{hot})
	for i := range 11 {
		events = append(events, hs.observe(now+int64(i+1)*5000, []glancesObservation{again})...)
	}
	if len(events) != 0 {
		t.Fatalf("one reading opened %+v", events)
	}
	if events = hs.observe(now+60_000, []glancesObservation{hot}); len(events) != 1 || !events[0].Opened {
		t.Fatalf("a second reading opened %+v", events)
	}
	// Repeats keep an open incident alive past the minute after which it is lost.
	for i := range 20 {
		if events = hs.observe(now+60_000+int64(i+1)*5000, []glancesObservation{again}); len(events) != 0 {
			t.Fatalf("a repeat closed it: %+v", events)
		}
	}
}

func TestSensorsOfOneNameSpeakWithTheHottest(t *testing.T) {
	cfg := GlancesConfig{Thresholds: GlancesThresholds{}}
	sensor := func(v float64) glancesSensor {
		return glancesSensor{Label: "Composite", Type: "temperature_core", Value: &v, Critical: glancesPtr(85)}
	}
	for _, order := range [][]glancesSensor{{sensor(90), sensor(40)}, {sensor(40), sensor(90)}} {
		var temps []glancesObservation
		for _, o := range glancesObservations(cfg, glancesQuicklook{}, nil, order, false) {
			if o.Kind == "temp" {
				temps = append(temps, o)
			}
		}
		if len(temps) != 1 || !temps[0].Bad || temps[0].Value != 90 {
			t.Errorf("temps %+v", temps)
		}
	}
}

func TestADiskThatLeftIsNoCurrentReading(t *testing.T) {
	now := time.Now()
	at := func(ago time.Duration, v float64) glancesSnap {
		return glancesSnap{Coarse: []glancesPoint{{float64(now.Add(-ago).UnixMilli()), v}}}
	}
	got := glancesCurrentSnaps(map[string]glancesSnap{"cpu": at(0, 5), "fs:/": at(10*time.Minute, 40), "fs:/old": at(20*24*time.Hour, 99)}, 5*time.Second)
	if _, ok := got["fs:/old"]; ok || len(got) != 2 {
		t.Errorf("current: %v", got)
	}
}

// "That is right" about a smaller backup still counts once the rotation has
// taken that archive.
func TestTheConfirmedCountOutlivesItsBackup(t *testing.T) {
	names := []string{"nextdash-auto-backup-2026-03-02T030000Z.zip", "nextdash-auto-backup-2026-03-01T030000Z.zip",
		"nextdash-auto-backup-2026-01-01T030000Z.zip"}
	counts := map[string]backupCount{names[0]: {Bookmarks: 100, OK: true}, names[1]: {Bookmarks: 100, OK: true}, names[2]: {Bookmarks: 900, OK: true}}
	held := 100
	accepted := autoBackupShrinkOK{AcceptedThrough: "nextdash-auto-backup-2026-02-01T030000Z.zip", Bookmarks: &held}
	for _, b := range classifyAutoBackups(names, counts, accepted) {
		if b.Class != backupFull {
			t.Errorf("%s is %v", b.Name, b.Class)
		}
	}
	counts[names[0]] = backupCount{Bookmarks: 5, OK: true}
	if b := classifyAutoBackups(names, counts, accepted)[0]; b.Class != backupShrunk || b.Reference != 100 {
		t.Errorf("a later real shrink is missed: %+v", b)
	}
}

func TestANetworkCheckHasItsOwnPushTag(t *testing.T) {
	site := monitorNotification{URL: "https://plex.example"}
	check := site
	check.CheckID = "n1"
	if monitorPushTag(site) == monitorPushTag(check) {
		t.Error("a recovered check replaces the site's own notice")
	}
}
