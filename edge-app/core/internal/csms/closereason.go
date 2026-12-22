package csms

import (
	"regexp"
	"strings"
	"time"
)

// Why a websocket ended, as far as the box can tell. The ws library hands the
// disconnect handler no cause, and its error channel reports only close codes
// other than 1000, 1001 and 1006 and failed writes; those are journaled as
// their own events when they arrive. The Disconnected event itself names the
// box's own shutdown, or else an inference from how long no OCPP message came
// from the station (pongs never reach the box), worded as a guess.
const (
	CloseBoxClosed   = "box_closed"        // the box ended the socket (shutdown; a removed station has no journal)
	CloseTimeout     = "timeout"           // inferred: no OCPP message for about the read wait
	ClosePeerClosed  = "peer_closed"       // inferred: the station or the network ended it earlier
	ClosePeerCode    = "peer_close_code"   // ConnectionError: a close frame with an unusual code
	ClosePingFailed  = "ping_write_failed" // ConnectionError: the box could not write its ping
	CloseWriteFailed = "write_failed"      // ConnectionError: the box could not write a message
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

// noteTransportError journals a library error under the station it names, at
// the moment it arrives. It runs on the library's error-drain goroutine while
// the disconnect handler runs on the socket's own goroutine, so the two have
// no fixed order: the error is therefore its own journal event
// (ConnectionError, or ConnectionRefused for a second socket of the same ID)
// instead of a note the Disconnected event would have to find in time.
func (s *Server) noteTransportError(err error, now time.Time) {
	msg := err.Error()
	s.mu.Lock()
	var id string
	for known := range s.chargers {
		if strings.Contains(msg, " "+known+":") || strings.Contains(msg, " "+known+" ") || strings.HasSuffix(msg, " "+known) {
			id = known
			break
		}
	}
	s.mu.Unlock()
	if id == "" {
		return
	}
	code, detail, action := "", "", "ConnectionError"
	switch {
	case strings.Contains(msg, "already exists, closing duplicate"):
		action, code = "ConnectionRefused", CloseDuplicate
		detail = "Ein zweiter Socket mit derselben Kennung wurde abgewiesen; der erste stand noch."
	case strings.Contains(msg, "failed to send ping"):
		code, detail = ClosePingFailed, "Der Ping der Box konnte nicht geschrieben werden: "+tail(msg)
	case strings.Contains(msg, "write failed"):
		code, detail = CloseWriteFailed, "Eine Nachricht der Box konnte nicht geschrieben werden: "+tail(msg)
	case strings.Contains(msg, "read failed unexpectedly"):
		// Only the number: a close frame's text is the station's own prose.
		code, detail = ClosePeerCode, "Die Ladesäule schloss mit einem ungewöhnlichen Close-Code"
		if m := closeCodeRE.FindStringSubmatch(msg); m != nil {
			detail += " " + m[1]
		}
		detail += "."
	default:
		return
	}
	s.journal.RecordConnectionReason(id, action, now, code, detail, 0, 0)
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
	if n, ok := s.closeCause[id]; ok { // only the box's own shutdown is noted ahead of time
		delete(s.closeCause, id)
		if time.Since(n.at) <= closeCauseWindow { // wall clock: n.at is stamped by the library's goroutines, not the injectable clock
			return n
		}
	}
	if silent >= socketPongWait*9/10 {
		return closeNote{code: CloseTimeout,
			detail: "Vermutlich Zeitüberschreitung: seit " + silent.Round(time.Second).String() + " kam keine OCPP-Nachricht (Lesefrist " + socketPongWait.String() + "); ob Pongs ausblieben, sieht die Box nicht."}
	}
	return closeNote{code: ClosePeerClosed,
		detail: "Vermutlich beendete die Gegenstelle die Verbindung (Close-Frame oder Abbruch), nach " + silent.Round(time.Second).String() + " ohne OCPP-Nachricht; der Grund wird nicht gemeldet."}
}
