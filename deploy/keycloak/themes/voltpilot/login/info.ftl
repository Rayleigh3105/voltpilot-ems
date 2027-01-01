<#--
  Info-Seite ("Sie sind bereits angemeldet.", "Konto aktualisiert", ...) und die
  erste Seite nach einem Link aus der Mail, bevor Keycloak dessen Schritte
  (requiredActions) ausfuehrt.

  Eine Einladung erkennt man an ihren Schritten: E-Mail-Adresse bestaetigen UND
  Passwort setzen. Jeder andere Link nennt seine Schritte beim Namen.
-->
<#import "template.ftl" as layout>
<#assign schritte = requiredActions![]>
<#assign einladung = schritte?seq_contains("VERIFY_EMAIL") && schritte?seq_contains("UPDATE_PASSWORD")>
<@layout.registrationLayout displayMessage=false; section>
<!-- template: info.ftl (voltpilot) -->
    <#if section = "header">
        <#if einladung>${msg("vpInviteTitle")}<#elseif schritte?has_content>${msg("vpStepsTitle")}<#elseif messageHeader??>${kcSanitize(msg("${messageHeader}"))?no_esc}<#else>${msg("vpInfoTitle")}</#if>
    <#elseif section = "hint">
        <#if einladung>
            <p class="vpl-hint">${msg("vpInviteHint")}</p>
        <#elseif schritte?has_content>
            <p class="vpl-hint">${msg("vpStepsHint")} <#list schritte as schritt><b>${kcSanitize(msg("requiredAction.${schritt}"))?no_esc}</b><#sep>, </#list></p>
        </#if>
    <#elseif section = "form">
        <#if !schritte?has_content>
        <div id="kc-info-message" class="vpl-alert is-info" role="status">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/></svg>
            <span class="instruction">${message.summary}</span>
        </div>
        </#if>
        <#if !skipLink??>
            <#if pageRedirectUri?has_content>
                <a class="vpl-submit" href="${pageRedirectUri}"><span class="vpl-submit-label">${msg("vpBackToPortal")}</span></a>
            <#elseif actionUri?has_content>
                <a class="vpl-submit" href="${actionUri}"><span class="vpl-submit-label">${msg(einladung?then("vpInviteSubmit", "vpContinue"))}</span></a>
            <#elseif (client.baseUrl)?has_content>
                <a class="vpl-submit" href="${client.baseUrl}"><span class="vpl-submit-label">${msg("vpBackToPortal")}</span></a>
            </#if>
        </#if>
    </#if>
</@layout.registrationLayout>
