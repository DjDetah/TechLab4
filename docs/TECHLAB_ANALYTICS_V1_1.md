# TechLab Analytics v1.1 — integrazione in sola lettura

Branch di sviluppo: `feature/analytics-v1-1`. **Non distribuire su produzione senza collaudo.**

## Funzionamento

- Pagina `?view=analytics` + voce **Analytics** nel menu amministrativo.
- Solo utenti TechLab autenticati con ruolo `manager` o `head_tech` possono aprire il modulo attraverso l'app.
- Dashboard v1.0 mantenuta in `public/analytics/index.html`; comunica con il modulo React attraverso `postMessage` stesso-origine, con verifica del parent.
- **Nessuna lettura Firestore all'apertura della pagina**, nessun `onSnapshot` e nessun `setInterval`.
- Click esplicito **Carica dati da TechLab** + conferma: una query completa di `repairs` (circa 4.383 documenti al 28/11/2026), senza retry automatico.
- Dati riutilizzabili solo nella memoria del tab durante la sessione; vengono rimossi al logout; foto/Base64 non trasferite al modulo.
- Alternativa Excel disponibile nel modulo HTML.
- L'accesso alla collection resta disciplinato dalle **regole di sicurezza Firestore**: il controllo del ruolo React è solo un ulteriore controllo UI e NON sostituisce regole server.

## Limiti noti

- Prima versione = **full read manuale**, non ancora sincronizzazione incrementale né report preaggregati. Ogni refresh manuale consuma nuovamente letture; usare con cautela nel piano Spark.
- La dashboard si basa su un motore HTML v1.0 incorporato, non ancora convertito in componenti React; scelta intenzionale per preservare metriche e interazioni già verificate.
- La pagina HTML statica è tecnicamente raggiungibile senza login all'indirizzo `/analytics/index.html`: non include dati e non interroga Firebase. Il percorso integrato e il flusso dei dati sono protetti dai controlli di autenticazione dell'app.
- La pagina non aggiunge letture alle VideoWall esistenti, che però continuano a usare polling molto costoso: vanno corrette separatamente.
- Le date sono adattate alla rappresentazione italiana presente nell'Excel precedente; validare a campione i tempi riportati in report e i fusi storici.
- Non effettuati test browser integrati o build di produzione in questa modifica: necessario controllo CI/preview prima del merge.

## Collaudo prima della distribuzione

1. `npm ci && npm run build` su branch; verificare anche eventuali errori di lint.
2. Login come manager/head_tech: aprire `?view=analytics`; senza click sul pulsante non devono partire letture `repairs`.
3. Login come operatore: il link non compare e il percorso diretto non deve mostrare i dati.
4. Premere **Carica dati da TechLab** una volta, confermare; verificare totalizzazione e breakdown per categorie/stati.
5. Confrontare con snapshot del 28/11/2026 (che era 4.383 record, 292 aperti) tenendo presente che il database nel frattempo può essere cambiato.
6. Controllare CSV, qualità dati, drill-down, date, accesso e cambio vista.
7. Verificare quote/telemetria letture, anche a dashboard aperta per 30 minuti (attesa: nessuna richiesta ripetuta dalla pagina Analytics).
8. Verificare CORS/CSP e regole Firebase; controllare che dati aziendali non siano nel bundle/static asset.
9. Nessun merge su `main` fino all'approvazione.

## Codice

- `src/AnalyticsView.jsx`: shell React, gating UI, adattamento Firestore e acquisizione manuale.
- `public/analytics/index.html`: dashboard offline, import Excel alternativo e bridge stesso-origine.
- `src/App.jsx`: router, autorizzazioni visive, menu e pulizia cache al logout.
