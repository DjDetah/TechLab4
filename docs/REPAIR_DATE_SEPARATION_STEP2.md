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
