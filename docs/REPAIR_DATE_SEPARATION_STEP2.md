# TechLab4 — Roadmap approvata del 28/11, passaggio 2: date/storico

Il piano recuperato dalla chat «Dimensionamento del Polmone» era: 1) letture Firestore/VideoWall, 2) gestione date, 3) export completi, 4) progetto nuovo DB, 5) migrazione e collaudo.

## Problema verificato nell'audit
- 4.232 riparazioni con data d'inizio e data di ripresa identiche.
- 10.818 eventi consecutivi con lo stesso stato.
- In TechLab4 il salvataggio di TAG, seriale, note, template, priorità e ricambi invocava updateStatus(repair.id, repair.status, ...): le date di processo venivano riscritte e la timeline riceveva un evento pur senza cambio stato.

## Modifica concordata
- Per i sei salvataggi già esistenti si usa updateRepairFields, che accetta solo campi di modifica ordinaria e normalizza TAG/seriale quando coinvolti.
- updateRepairFields non scrive stato, timeline, data inizio, data ripresa, data uscita o altre date di processo. Aggiorna lastUpdate come metadato tecnico.
- I veri cambi di stato continuano a richiamare updateStatus.
- Nessuna correzione retroattiva, riscrittura storica o nuovo criterio di data: le regole per primo avvio, ripresa e spedizione restano da verificare, non vengono inventate qui.
- Nessuna chiamata a Firestore durante la preparazione. Nessun intervento su main o produzione. Test offline obbligatori prima di qualunque collaudo in anteprima.

## Completamento del primo blocco di correzione

L'audit dello stesso branch ha rilevato una settima modifica con stato invariato non inclusa nella PR precedente: la **riassegnazione del tecnico**. Ora impiega il metodo esistente `updateRepairFields` e aggiorna soltanto `assignedTo`, `assignmentHistory` e il timestamp tecnico `lastUpdate`. Anche l'handler UI delle transizioni non agisce quando riceve lo stato già corrente. Non vengono aggiunti eventi fittizi né riscritte date da queste azioni.

### Transizioni reali: anomalie osservate, regole non ancora concordate

- Entrando in `In Lavorazione`, `updateStatus` scrive sia `dateStart` che `dateResume`, anche al primo avvio.
- Tornando a `In Lavorazione` da `Attesa Parti`, `Staging` o `Rientro RMA`, vengono sovrascritte entrambe.
- Passando da `Riparato` a `Spedito`, `dateOut` viene riscritta.
- Il modulo Mobile richiama `service.updateRepairStatus`, inesistente nel servizio attuale, e utilizza lo stato `Pronto`, non presente nell'elenco `STATUS_FLOW` della UI principale. Questo problema viene censito, **non risolto in questa modifica**, perché non erano state concordate nuove regole per le transizioni Mobile.

**Nessuna delle tre regole cronologiche delle transizioni reali viene cambiata da questo intervento**. Non correggere automaticamente lo storico dei 4.232 record e dei 10.818 eventi anomali. Occorre distinguere nell'approvazione successiva il primo inizio, le riprese e il significato di uscita rispetto alla spedizione. Nessuna lettura o scrittura Firestore è stata effettuata per questo audit.
