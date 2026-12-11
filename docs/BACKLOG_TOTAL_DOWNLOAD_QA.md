# Download backlog totale TechLab — collaudo

Branch: `fix/backlog-total-download`, derivata da `fix/complete-exports-step3`.
Non mergere in `main` prima del collaudo e dell'approvazione.

## Funzione

Nella Dashboard operativa, accanto a `CSV pagina`, appare `Scarica backlog totale`.
Il pulsante è utilizzabile solo con ruolo `manager` e su comando esplicito (con conferma).

1. Il client esegue un conteggio preliminare dell'archivio Firestore `repairs`.
2. Interrompe prima della lettura se il database contiene più di 6.000 record.
3. Legge in pagine da 200, con pulsante Interrompi; verifica il numero totale al termine.
4. Filtra **solo localmente** gli stati conclusi: `Riparato`, `Spedito`, `Reso`, `Annullato`.
5. Scarica un unico CSV apribile in Excel, con una riga per ciascuna lavorazione aperta, inclusi `Ingresso`, `Diagnosi`, `In Lavorazione`, `Attesa Parti`, `In RMA`, `Rientro RMA` e `Staging`.
6. Gli stati sconosciuti rimangono nel file e sono segnalati all'utente.
7. Riporta il totale delle lavorazioni estratte, il totale dei record verificati e l'orario di acquisizione.
8. Non esegue alcuna scrittura sul database e non esporta le foto nel CSV.

Questa operazione consuma quota di lettura. Non è pianificata automaticamente e non è attivata all'apertura della dashboard.

## Differenze dalle altre funzioni

- `CSV pagina` esporta solo i record visibili nella pagina corrente.
- `Scarica backlog totale` esporta tutte le lavorazioni **non concluse**, anche non visibili o in pagine successive.
- `Impostazioni > Archivio completo` esporta **tutto lo storico** (chiusi inclusi), tramite JSON e CSV.

## Collaudo richiesto

- Ruolo Manager: pulsante abilitato; altri ruoli: disabilitato.
- Conferma e annullamento senza letture non richieste.
- Somma delle lavorazioni non concluse equivalente al totale CSV.
- Nessun taglio da paginazione o filtri di dashboard.
- File in UTF-8 BOM con separatore ; per Excel.
- Test di regressione CSV e salvataggi.
- Se il totale cambia durante l'estrazione, la funzione può rilevare modifiche al **conteggio** ma non garantisce uno snapshot transazionale in presenza di aggiornamenti simultanei. Ripetere durante una finestra stabile per verifiche che richiedono consistenza assoluta.
- Non inviare il CSV fuori dai soggetti autorizzati: contiene dati operativi.

## Vincoli

Il ramo è basato su una branch di sviluppo già predisposta con export completo. Non coincide con la versione attualmente in produzione su `main`.
