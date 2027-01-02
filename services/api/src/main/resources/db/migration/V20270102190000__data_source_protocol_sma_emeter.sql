-- Der SMA Energy Meter / Sunny Home Manager (Multicast, nur hörend) ist ein eigenes Protokoll einer
-- Datenquelle. Die Liste ist das ganze Vokabular (DatenquelleRegeln.Protokoll): 'kaco_serial' und
-- 'kostal_piko_rtu' standen dort, aber nie in dieser Prüfung.
ALTER TABLE data_source DROP CONSTRAINT IF EXISTS data_source_protokoll_chk;
ALTER TABLE data_source ADD CONSTRAINT data_source_protokoll_chk
    CHECK (protokoll IN ('modbus_tcp', 'sunspec_modbus', 'mqtt', 'http', 'ocpp', 'solarman_v5', 'kaco_serial',
                         'kostal_piko_rtu', 'sma_emeter'));
