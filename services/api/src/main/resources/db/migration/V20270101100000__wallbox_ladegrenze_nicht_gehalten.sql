-- device_charge_connector.limit_ignored: die Box misst an diesem Stecker dauerhaft mehr als die
-- vorgegebene Ladegrenze (Herzschlag `chargers`, docs/contracts/ocpp-chargers-gruende.md).
ALTER TABLE device_charge_connector
    ADD COLUMN IF NOT EXISTS limit_ignored BOOLEAN NOT NULL DEFAULT false;
