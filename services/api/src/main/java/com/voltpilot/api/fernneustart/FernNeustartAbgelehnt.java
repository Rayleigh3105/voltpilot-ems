package com.voltpilot.api.fernneustart;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;

/** Ein Auftrag, der nicht hinausgeht: Status, fester Code, ein Satz und - bei zu_oft - ab wann wieder. */
public class FernNeustartAbgelehnt extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Instant wiederAb;

    public FernNeustartAbgelehnt(HttpStatus status, String code, String satz, Instant wiederAb) {
        super(satz);
        this.status = status;
        this.code = code;
        this.wiederAb = wiederAb;
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    public Instant wiederAb() {
        return wiederAb;
    }

    public Map<String, Object> koerper() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("code", code);
        m.put("message", getMessage());
        if (wiederAb != null) {
            m.put("wiederAb", wiederAb.toString());
        }
        return m;
    }
}
