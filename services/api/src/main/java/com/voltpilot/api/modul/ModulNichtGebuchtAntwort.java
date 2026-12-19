package com.voltpilot.api.modul;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Rendert {@link ModulNichtGebucht} für jede Route gleich, wie {@code RechtFehltAntwort} die fehlende Berechtigung. */
@RestControllerAdvice
public class ModulNichtGebuchtAntwort {

    @ExceptionHandler(ModulNichtGebucht.class)
    public ResponseEntity<Map<String, Object>> nichtGebucht(ModulNichtGebucht e) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(e.koerper());
    }
}
