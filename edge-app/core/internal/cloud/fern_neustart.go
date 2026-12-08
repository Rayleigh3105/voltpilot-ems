package cloud

import (
	"fmt"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/fernneustart"
)

// PublishFernNeustartQuittung sendet eine Quittung des Fern-Neustarts auf
// .../v2/fern-neustart-quittung (docs/contracts/v2/mqtt-fern-neustart.md §4) -
// NICHT retained, QoS 1, im eigenen v2/#-Unterbaum der Box. Eine Quittung, die
// die Cloud verwerfen müsste, ist hier ein Fehler: die Box sendet sie nie.
func (l *Link) PublishFernNeustartQuittung(q fernneustart.Quittung) error {
	raw, err := q.Nutzlast(fernneustart.Identitaet{TenantID: l.identity.TenantID, SiteID: l.identity.SiteID,
		DeviceID: l.identity.DeviceID})
	if err != nil {
		return err
	}
	tok := l.client.Publish(l.topic(fernneustart.TopicQuittung), 1, false, raw)
	if !tok.WaitTimeout(10 * time.Second) {
		return fmt.Errorf("fern-neustart quittung publish timed out")
	}
	return tok.Error()
}
