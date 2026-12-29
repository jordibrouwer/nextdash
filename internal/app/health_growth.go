package app

import "time"

/*
How far a monitored bookmark has grown, for the garden widget.

A plant grows with the days without an outage and goes back one stage when there
is one, so a server that restarted costs a stage and not the whole garden. It is
worked out from the history each time and stored nowhere.

The history is a window of 90 days that slides. A monitor whose history fills it
starts the window fully grown: counted from nothing, an outage would weigh more
every day it got older, and the plant would shrink without a new one.
*/

// growthStages is how many days a plant needs for each stage: seedling, young,
// grown, in bloom.
var growthStages = [4]int{0, 7, 30, 90}

// growthWindowSlack is how many days may be missing at the start of a full
// window: a server that was off that day must not take the bloom away.
const growthWindowSlack = 2

const dayMs = int64(24 * time.Hour / time.Millisecond)

// MonitorGrowth is one plant.
type MonitorGrowth struct {
	Stage   int `json:"stage"`   // index into growthStages
	Clean   int `json:"clean"`   // whole days since the last outage, at most 90
	Watched int `json:"watched"` // whole days of history, at most 90
	Next    int `json:"next"`    // days to the next stage; 0 in bloom
}

func growthStage(days int) int {
	stage := 0
	for i, need := range growthStages {
		if days >= need {
			stage = i
		}
	}
	return stage
}

// monitorGrowth replays the days, oldest first. A single failed check is a blip,
// unless it was the only one of the day. A day without checks (nextDash was off)
// is not an outage. An outage that runs past midnight is one outage, and each
// further day that is down from start to end costs another stage.
func monitorGrowth(samples []HealthSample, days []HealthDay, now time.Time) *MonitorGrowth {
	full := growthStages[3]
	byDay := map[int64]HealthDay{}
	for _, d := range foldSamplesIntoDays(append([]HealthDay(nil), days...), samples) {
		if d.N > 0 {
			byDay[d.D] = d
		}
	}
	today := dayStart(now)
	first := today
	for d := range byDay {
		if d < first {
			first = d
		}
	}
	watched := int((today - first) / dayMs)
	score := 0
	if watched >= full-growthWindowSlack {
		watched, score = full, full
		first = today - int64(full)*dayMs
	}

	clean, wasBad := 0, false
	for d := first; d <= today; d += dayMs {
		if day, checked := byDay[d]; checked {
			failed := day.N - day.U
			bad := failed >= 2 || day.U == 0
			if bad {
				if !wasBad || day.U == 0 {
					score = growthStages[max(growthStage(score)-1, 0)]
				}
				clean, wasBad = 0, true
				continue
			}
		}
		wasBad = false
		if d < today { // today counts once it is over
			clean++
			score = min(score+1, full)
		}
	}

	out := &MonitorGrowth{Stage: growthStage(score), Clean: min(clean, full), Watched: watched}
	if out.Stage < len(growthStages)-1 {
		out.Next = growthStages[out.Stage+1] - score
	}
	return out
}
