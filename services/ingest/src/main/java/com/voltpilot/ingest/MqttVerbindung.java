package com.voltpilot.ingest;

import org.eclipse.paho.client.mqttv3.IMqttAsyncClient;
import org.eclipse.paho.client.mqttv3.MqttConnectOptions;
import org.eclipse.paho.client.mqttv3.MqttException;
import org.springframework.integration.mqtt.core.DefaultMqttPahoClientFactory;
import org.springframework.integration.mqtt.core.MqttPahoClientFactory;

/**
 * Die eine Stelle, die festlegt, wie der ingest mit EMQX spricht.
 *
 * <p>Alles, was Messwerte oder Ereignisse trägt, liest über die DAUERHAFTE Verbindung: feste
 * Kennung, Sitzung bleibt bestehen, quittiert wird von Hand. Zwischen dem Ende des einen und dem
 * Start des nächsten ingest, und solange Redpanda nicht kann, hält EMQX die Nachrichten dann in
 * dieser Sitzung. Ohne sie wären sie weg: die Box löscht einen Wert, sobald EMQX ihn bestätigt, ob
 * ein Zuhörer da war oder nicht. Wie viel EMQX hält, steht in services/ingest/README.md.
 */
final class MqttVerbindung {

    /**
     * Längste Pause zwischen zwei Verbindungsversuchen. Paho verdoppelt sie ab 1 s bis zur Vorgabe
     * von 128 s; nach einem langen Ausfall von EMQX kämen die Boxen sofort zurück, ihr Zuhörer aber
     * erst zwei Minuten später. Paho prüft die Grenze VOR dem Verdoppeln, es werden also bis zu 8 s.
     */
    static final int WIEDERVERBINDEN_HOECHSTENS_MS = 5000;

    private MqttVerbindung() {}

    /** Für alles, was beim Neustart neu gefragt wird (Anmeldung neuer Boxen): keine Sitzung. */
    static MqttPahoClientFactory fluechtig(String brokerUrl, String username, String password) {
        DefaultMqttPahoClientFactory fabrik = new DefaultMqttPahoClientFactory();
        fabrik.setConnectionOptions(optionen(brokerUrl, username, password, true));
        return fabrik;
    }

    static MqttPahoClientFactory dauerhaft(String brokerUrl, String username, String password) {
        DefaultMqttPahoClientFactory fabrik = new VonHandQuittiert();
        fabrik.setConnectionOptions(optionen(brokerUrl, username, password, false));
        return fabrik;
    }

    private static MqttConnectOptions optionen(String brokerUrl, String username, String password,
            boolean cleanSession) {
        MqttConnectOptions options = new MqttConnectOptions();
        options.setServerURIs(new String[] {brokerUrl});
        options.setCleanSession(cleanSession);
        options.setAutomaticReconnect(true);
        options.setMaxReconnectDelay(WIEDERVERBINDEN_HOECHSTENS_MS);
        options.setConnectionTimeout(10);
        options.setKeepAliveInterval(30);
        if (username != null && !username.isBlank()) {
            options.setUserName(username);
            options.setPassword(password == null ? new char[0] : password.toCharArray());
        }
        return options;
    }

    /**
     * Schaltet das Quittieren von Hand ein, BEVOR verbunden wird. Der Adapter von Spring Integration
     * (7.1) tut es erst nach einem gelungenen {@code connect()}: ist EMQX beim Start nicht da, nie,
     * und sonst zu spät für die Nachrichten, die EMQX aus der Sitzung sofort nach dem Verbinden
     * schickt. Paho quittiert sie dann selbst, bevor Redpanda sie hat.
     */
    private static final class VonHandQuittiert extends DefaultMqttPahoClientFactory {
        @Override
        public IMqttAsyncClient getAsyncClientInstance(String uri, String clientId) throws MqttException {
            IMqttAsyncClient client = super.getAsyncClientInstance(uri, clientId);
            client.setManualAcks(true);
            return client;
        }
    }
}
