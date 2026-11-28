# Hotfix VideoWall — Firestore listeners (28/11/2026)

## Modifica
- Tre VideoWall: videowall, videowall2, videowall3. Eliminato polling completo repairs a 15 s e 15 min.
- La lettura repairs usa onSnapshot: una acquisizione iniziale completa, poi modifiche in tempo reale finché connesso.
- Mappatura documenti condivisa con getRepairs() per non cambiare KPI.
- Anche settings e daily_snapshots (per videowall2) usano listener.
- Indicatore sincronizzato/cache/errore visibile su tutte e tre.
- Nessuna modifica Firestore o Security Rules; solo branch di prova.

## Limiti sui costi
- Prima apertura: circa 4.400 letture documentali per VideoWall, quindi non zero.
- Connessione continua: principalmente modifiche anziché full reread periodici.
- Riconnessioni, nuove tab, modifiche agli indici e reload possono comportare ulteriori addebiti; verificare la quota reale.
- Restano da ottimizzare altre funzioni getRepairs in TechLab.

## Collaudo richiesto
1. Aprire ogni VideoWall in Preview e confrontare i numeri con la versione precedente.
2. Lasciare aperto uno schermo almeno 10 minuti e verificare la rete: nessuna query full periodica.
3. Modificare una lavorazione di prova autorizzata e osservare l'aggiornamento senza reload.
4. Verificare cache/offline e riconnessione; controllare quote Firestore.
5. Testare la chiusura tab e lo sgancio del listener.
6. Evitare merge su main prima di approvazione.

## Rollback
Il branch main rimane invariato. Solo dopo merge autorizzato prevedere rollback deployment precedente.