package app

import (
	"testing"
	"time"
)

func TestReview20OldProcessorReadIsNoReading(t *testing.T) {
	s := newCPUSampler()
	s.percentFrom(0, 100)
	if got := s.percentFrom(0, 200); got == nil || *got != 100 {
		t.Fatalf("a beat later: %v", got)
	}
	s.lastAt = time.Now().Add(-8 * time.Hour)
	if !s.stale() {
		t.Error("eight hours old and not stale")
	}
	if got := s.percentFrom(2880000, 2880000+6000); got != nil {
		t.Errorf("the average of a night shown as now: %v", *got)
	}
	if got := s.percentFrom(2880000, 2880000+7000); got == nil || *got != 100 {
		t.Errorf("the read after it: %v", got)
	}
}
