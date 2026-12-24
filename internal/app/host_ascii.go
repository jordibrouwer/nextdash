package app

import "strings"

/*
asciiHost is a host name as DNS wants it: every label with other letters in it
written as punycode (bücher.example is xn--bcher-kva.example). net/http does
this for the pages it fetches; a lookup or a dial of our own has to do it
itself, or every check on such an address says it does not resolve.

An address, or a name that is plain already, comes back as it is.
*/
func asciiHost(host string) string {
	plain := true
	for i := 0; i < len(host); i++ {
		if host[i] >= 0x80 {
			plain = false
			break
		}
	}
	if plain {
		return host
	}
	// The other full stops that read as a dot in a host name.
	host = strings.NewReplacer("\u3002", ".", "\uff0e", ".", "\uff61", ".").Replace(strings.ToLower(host))
	labels := strings.Split(host, ".")
	for i, label := range labels {
		for _, r := range label {
			if r >= 0x80 {
				labels[i] = "xn--" + punycode(label)
				break
			}
		}
	}
	return strings.Join(labels, ".")
}

// punycode is the encoding of RFC 3492 for one label, without its xn--.
func punycode(label string) string {
	const (
		base, tMin, tMax = 36, 1, 26
		skew, damp       = 38, 700
	)
	runes := []rune(label)
	var out []byte
	for _, r := range runes {
		if r < 0x80 {
			out = append(out, byte(r))
		}
	}
	basic := len(out)
	if basic > 0 {
		out = append(out, '-')
	}
	digit := func(d int) byte {
		if d < 26 {
			return byte('a' + d)
		}
		return byte('0' + d - 26)
	}
	n, delta, bias := rune(0x80), 0, 72
	for done := basic; done < len(runes); {
		next := rune(0x10ffff)
		for _, r := range runes {
			if r >= n && r < next {
				next = r
			}
		}
		delta += int(next-n) * (done + 1)
		n = next
		for _, r := range runes {
			if r < n {
				delta++
			}
			if r != n {
				continue
			}
			q := delta
			for k := base; ; k += base {
				t := min(max(k-bias, tMin), tMax)
				if q < t {
					break
				}
				out = append(out, digit(t+(q-t)%(base-t)))
				q = (q - t) / (base - t)
			}
			out = append(out, digit(q))
			// How far apart the next ones are expected to be.
			if done == basic {
				delta /= damp
			} else {
				delta /= 2
			}
			delta += delta / (done + 1)
			k := 0
			for ; delta > (base-tMin)*tMax/2; k += base {
				delta /= base - tMin
			}
			bias = k + (base-tMin+1)*delta/(delta+skew)
			delta = 0
			done++
		}
		delta++
		n++
	}
	return string(out)
}
