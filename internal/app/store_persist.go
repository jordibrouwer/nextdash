package app

import (
	"encoding/json"
	"os"
	"path/filepath"
)

/*
settings.json holds secrets next to the preferences: the alert address (a
Telegram one carries the bot token), the Pushover token and user key, the
archive key and a private calendar address. It is this user's only. Decided
here rather than at the dozen places that write it.
*/
const (
	settingsFileName             = "settings.json"
	settingsFileMode os.FileMode = 0600
)

// restrictSettingsFile closes a settings file an earlier release left 0644,
// without waiting for the next save.
func restrictSettingsFile(path string) {
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() == settingsFileMode {
		return
	}
	if err := os.Chmod(path, settingsFileMode); err != nil {
		logWarn(logComponentStore, "%s stays readable for other accounts: %v", filepath.Base(path), err)
	}
}

// syncFile flushes a file or directory to disk. A variable for one reason: the
// test binary swaps in a no-op (main_test.go), because thousands of tests each
// seeding a store spent most of their time waiting for the disk. Production
// code never assigns it.
var syncFile = (*os.File).Sync

/*
writeFileAtomic is every write to the data directory, so it is also where a
failed one is finally said out loud.

Callers vary in what they do with the error — some report it, several drop it —
and a disk that has filled up or a directory that turned read-only is the kind
of thing a reader needs to hear the first time it happens, not the third time
something quietly did not save.
*/
func writeFileAtomic(path string, data []byte, perm os.FileMode) (err error) {
	if filepath.Base(path) == settingsFileName {
		perm = settingsFileMode
	}
	defer func() {
		if err != nil {
			logError(logComponentStore, "%s could not be written: %v", filepath.Base(path), err)
			if activityEnabled(activityCategoryStore) {
				logActivity(activityCategoryStore, "store.write_failed", map[string]any{
					"file":  filepath.Base(path),
					"error": err.Error(),
				}, "")
			}
		}
	}()

	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}

	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	success := false
	defer func() {
		if !success {
			_ = os.Remove(tmpPath)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := syncFile(tmp); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	success = true
	// The rename is atomic but not yet durable: until the directory entry itself
	// is flushed, a power cut can leave the file at its old contents -- or at
	// neither name. Failing here is not worth reporting to the caller, whose
	// write did land; the fsync is best effort on filesystems that refuse it.
	syncDir(dir)
	return nil
}

// stageFileBeside writes data, synced, to a temp file in path's directory and
// returns its name, ready to be renamed over path. A caller that must replace
// several files together stages them all first, so a full disk is found before
// any of them is touched.
func stageFileBeside(path string, data []byte, perm os.FileMode) (string, error) {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return "", err
	}
	tmpPath := tmp.Name()
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Chmod(perm)
	}
	if err == nil {
		err = syncFile(tmp)
	}
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(tmpPath)
		return "", err
	}
	return tmpPath, nil
}

// syncDir flushes a directory entry so a completed rename survives a crash.
func syncDir(dir string) {
	handle, err := os.Open(dir)
	if err != nil {
		return
	}
	_ = syncFile(handle)
	_ = handle.Close()
}

/*
readJSONForWrite reads path into v for a read-modify-write. A missing file
leaves v as it was; any other read or decode failure is returned, so the caller
does not save over a file it could not read.

The readers beside each store answer an empty value for every failure, which is
right for a read and wrong before a write: one failed read, and the save that
followed kept only the entry it changed.
*/
func readJSONForWrite(path string, v any) error {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

/*
readStateFile reads path into v before a read-modify-write of state the server
keeps for itself. A missing file leaves v as it was. A file that does not parse
is set aside as <name>.broken and v is left as it was, so the state starts
again without the damaged file being written over. A file that is there and
cannot be read is an error: the caller must not save.
*/
func readStateFile[T any](path, component string, v *T) error {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var parsed T
	if err := json.Unmarshal(data, &parsed); err != nil {
		if renameErr := os.Rename(path, path+".broken"); renameErr != nil {
			return renameErr
		}
		logWarn(component, "%s could not be parsed and was set aside as %s.broken: %v", filepath.Base(path), filepath.Base(path), err)
		return nil
	}
	*v = parsed
	return nil
}

// keepDamagedCopy copies path to <name>.broken when it no longer parses as a T,
// before a save that starts from what could be read replaces it. A file that is
// there and cannot be read is an error: the caller must not save.
func keepDamagedCopy[T any](path string) error {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	var parsed T
	parseErr := json.Unmarshal(data, &parsed)
	if parseErr == nil {
		return nil
	}
	if err := writeFileAtomic(path+".broken", data, 0600); err != nil {
		return err
	}
	logWarn(logComponentStore, "%s could not be parsed; it is kept as %s.broken before the save: %v", filepath.Base(path), filepath.Base(path), parseErr)
	return nil
}

func writeIndentJSONFile(path string, v any) error {
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return writeFileAtomic(path, data, 0644)
}
