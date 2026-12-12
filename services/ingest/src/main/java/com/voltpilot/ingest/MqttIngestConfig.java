package com.voltpilot.ingest;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.integration.channel.DirectChannel;
import org.springframework.integration.mqtt.core.MqttPahoClientFactory;
import org.springframework.integration.mqtt.inbound.MqttPahoMessageDrivenChannelAdapter;
import org.springframework.integration.mqtt.support.DefaultPahoMessageConverter;
import org.springframework.messaging.MessageChannel;

/**
 * MQTT ingress from EMQX. A Paho v3 message-driven adapter subscribes to the
 * telemetry topic filter at QoS1 and drops each message onto
 * {@code mqttInboundChannel}, where {@link TelemetryIngestHandler} validates and
 * forwards it to Redpanda. The session is durable and each message is acknowledged
 * by hand, only once Redpanda has it ({@link BestaetigterVersand}): what EMQX takes
 * while ingest restarts or Redpanda is away waits in that session instead of being lost.
 */
@Configuration
public class MqttIngestConfig {

    static final String INBOUND_CHANNEL = "mqttInboundChannel";
    static final String DAUERHAFT = "dauerhafteMqttClientFactory";

    @Bean
    @Primary
    public MqttPahoClientFactory mqttClientFactory(
            @Value("${voltpilot.mqtt.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.mqtt.username:}") String username,
            @Value("${voltpilot.mqtt.password:}") String password) {
        return MqttVerbindung.fluechtig(brokerUrl, username, password);
    }

    /** Everything that carries measurements or events reads through this one ({@link MqttVerbindung}). */
    @Bean(name = DAUERHAFT)
    public MqttPahoClientFactory dauerhafteMqttClientFactory(
            @Value("${voltpilot.mqtt.broker-url:tcp://localhost:1883}") String brokerUrl,
            @Value("${voltpilot.mqtt.username:}") String username,
            @Value("${voltpilot.mqtt.password:}") String password) {
        return MqttVerbindung.dauerhaft(brokerUrl, username, password);
    }

    @Bean(name = INBOUND_CHANNEL)
    public MessageChannel mqttInboundChannel() {
        return new DirectChannel();
    }

    @Bean
    public MqttPahoMessageDrivenChannelAdapter mqttInboundAdapter(
            @Qualifier(DAUERHAFT) MqttPahoClientFactory clientFactory,
            @Value("${voltpilot.mqtt.client-id:voltpilot-ingest}") String clientIdPrefix,
            @Value("${voltpilot.mqtt.telemetry-topic-filter:ems/+/+/+/telemetry}") String topicFilter,
            @Value("${voltpilot.mqtt.qos:1}") int qos) {
        // The FIXED client id is what ties the durable session to ingest: a restart finds its own
        // session again. A second ingest with the same prefix would push this one off the broker -
        // it runs with one replica (docs/k8s-readiness.md).
        MqttPahoMessageDrivenChannelAdapter adapter =
                new MqttPahoMessageDrivenChannelAdapter(clientIdPrefix + "-telemetry", clientFactory, topicFilter);
        adapter.setQos(qos);
        adapter.setManualAcks(true);
        adapter.setCompletionTimeout(5000);
        adapter.setDisconnectCompletionTimeout(5000);
        adapter.setConverter(new DefaultPahoMessageConverter());
        adapter.setOutputChannel(mqttInboundChannel());
        return adapter;
    }
}
