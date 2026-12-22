package csms

import (
	"regexp"
	"strings"
	"time"
)

// Why a websocket ended, as far as the box can tell. The ws library hands the
// disconnect handler no cause, and its error channel reports only close codes
// other than 1000, 1001 and 1006 and failed writes. So the cause is the
// library's last error for that station when there is one, the box's own
// close when it made one, and otherwise an inference from how long the
// station had been silent - labelled as such, never as a read-out.
const (
	CloseBoxClosed   = "box_closed"        // the box ended the socket (shutdown; a removed station has no journal)
	CloseTimeout     = "timeout"           // no frame within the read wait: a ping/pong timeout
	ClosePeerClosed  = "peer_closed"       // the station ended it, or the network dropped it, before the read wait
	ClosePeerCode    = "peer_close_code"   // a close frame with an unusual code
	ClosePingFailed  = "ping_write_failed" // the box could not write its ping
	CloseWriteFailed = "write_failed"      // the box could not write a message
	CloseDuplicate   = "duplicate"         // a second socket of the same ID was refused
)

// closeNote is one reason, remembered until the socket's disconnect arrives.
type closeNote struct {
	at     time.Time
	code   string
	detail string
}

// closeCauseWindow is how long an error stays a candidate cause: the library
// reports it from the same goroutine that then closes the socket.
const closeCauseWindow = 3 * time.Second

var closeCodeRE = regexp.MustCompile(`close (\d+)`)

func (s *Server) setCloseCauseLocked(id string, n closeNote) {
	if s.closeCause == nil {
		s.closeCause = map[string]closeNote{}
	}
	s.closeCause[id] = n
}

// noteTransportError files a library error under the station it names.
func (s *Server) noteTransportError(err error, now time.Time) {
	msg := err.Error()
	s.mu.Lock()
	var refused string
	defer func() {
		s.mu.Unlock()
		if refused != "" {
			// The refused socket is the NEW one; the old one stays. Journalled
			// as its own fact: it is how a station that reconnects before the
			// box noticed the old socket's death shows up.
			s.journal.RecordConnectionReason(refused, "ConnectionRefused", now, CloseDuplicate,
				"Ein zweiter Socket mit derselben Kennung wurde abgewiesen; der erste stand noch.", 0, 0)
		}
	}()
	for id := range s.chargers {
		if !strings.Contains(msg, " "+id+":") && !strings.Contains(msg, " "+id+" ") && !strings.HasSuffix(msg, " "+id) {
			continue
		}
		n := closeNote{at: now}
		switch {
		case strings.Contains(msg, "already exists, closing duplicate"):
			refused = id
			return
		case strings.Contains(msg, "failed to send ping"):
			n.code, n.detail = ClosePingFailed, "Der Ping der Box konnte nicht geschrieben werden: "+tail(msg)
		case strings.Contains(msg, "write failed"):
			n.code, n.detail = CloseWriteFailed, "Eine Nachricht der Box konnte nicht geschrieben werden: "+tail(msg)
		case strings.Contains(msg, "read failed unexpectedly"):
			n.code, n.detail = ClosePeerCode, "Die Ladesäule schloss mit einem Close-Code"
			if m := closeCodeRE.FindStringSubmatch(msg); m != nil {
				n.detail += " " + m[1]
			}
			n.detail += ": " + tail(msg)
		default:
			continue
		}
		s.setCloseCauseLocked(id, n)
		return
	}
}

// tail keeps the library's cause after the last colon-space, the part that
// names the failure rather than the station.
func tail(msg string) string {
	if i := strings.LastIndex(msg, ": "); i >= 0 {
		return msg[i+2:]
	}
	return msg
}

// classifyCloseLocked decides the reason of the disconnect happening now.
// Call with s.mu held.
func (s *Server) classifyCloseLocked(id string, silent time.Duration) closeNote {
	if n, ok := s.closeCause[id]; ok {
		delete(s.closeCause, id)
		if time.Since(n.at) <= closeCauseWindow { // wall clock: n.at is stamped by the library's goroutines, not the injectable clock
			return n
		}
	}
	if silent >= socketPongWait*9/10 {
		return closeNote{code: CloseTimeout,
			detail: "Seit " + silent.Round(time.Second).String() + " kam kein Frame und keine Pong-Antwort (Frist " + socketPongWait.String() + ")."}
	}
	return closeNote{code: ClosePeerClosed,
		detail: "Die Gegenstelle beendete die Verbindung nach " + silent.Round(time.Second).String() + " Stille (Close-Frame oder Abbruch, der Code wird nicht gemeldet)."}
}
