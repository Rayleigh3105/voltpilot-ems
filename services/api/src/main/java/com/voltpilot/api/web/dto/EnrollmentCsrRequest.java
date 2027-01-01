package com.voltpilot.api.web.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * CSR upload for first-boot device enrollment. {@code csrPem} is a PEM-encoded
 * PKCS#10 request generated ON the device (the private key never leaves it);
 * the size cap refuses oversized anonymous payloads before any parsing (PEM is
 * ASCII, so the character cap equals the byte cap). {@code deviceInfo} is
 * optional free-form metadata (model, firmware) recorded for support.
 * {@code previousKeySignature} is optional and only needed to replace a waiting
 * request by one with another key: Base64 signature of the previous key, see
 * {@code Csrs#wechselUnterschrieben}.
 */
public record EnrollmentCsrRequest(
        @NotBlank @Size(max = 20_480) String csrPem,
        @Size(max = 500) String deviceInfo,
        @Size(max = 2_048) String previousKeySignature) {
}
