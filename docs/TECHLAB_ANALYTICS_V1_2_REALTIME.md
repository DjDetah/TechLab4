# TechLab Analytics v1.2 — sincronizzazione incrementale con listener

## Ambito
- Basato su feature/analytics-v1-1. Branch indipendente dall'hotfix VideoWall.
- Pagina /?view=analytics invariata; report esistenti invariati.
- Nessuna scrittura Firestore e nessun cambiamento al database.

## Comportamento
- Nessuna lettura Firestore all'apertura.
- Il pulsante Attiva Live richiede consenso e avvia un listener onSnapshot su tutta la collection repairs.
- L'evento iniziale acquisisce tutti i documenti; gli eventi successivi aggiornano solo aggiunte, modifiche e rimozioni nella mappa locale.
- Il bridge verso il report applica delta per ID senza perdere filtri e selezione pagina.
- Non usa lastUpdate come cursore: cattura anche gli aggiornamenti senza timestamp applicativo.
- Sospendi Live sgancia il listener. Uscendo dalla pagina il listener viene chiuso.
- La memoria della sessione conserva l'ultimo snapshot e viene svuotata al logout.
- Importando Excel il listener viene sospeso e l'archivio live viene rimosso dalla memoria della pagina per non sovrascrivere il file.
- L'iframe può chiedere al parent un full snapshot solo in memoria se ha perso la prima sincronizzazione.

## Quota
- Prima attivazione: circa una lettura per documento (4.383 al 28/11/2026).
- Durante la connessione regolare, Firestore notifica i cambiamenti; non è più richiesto il getDocs integrale ad ogni aggiornamento.
- Dopo sospensione, cambio pagina o riconnessione può essere necessario scaricare nuovamente l'archivio, quindi monitorare quota.
- Nessuna promessa di costo zero: si propone successivamente un repository di snapshot aggregati per diminuire anche il costo iniziale.

## Collaudo
1. Preview come manager/head_tech, aprire Analytics: nessuna query repairs prima del click.
2. Attivare Live una volta; verificare i KPI contro l'Excel e che la fonte sia indicata Firestore.
3. Modificare una lavorazione di prova e verificare l'aggiornamento automatico dei conteggi e la conservazione dei filtri.
4. Creare ed eliminare un record solo in ambiente di test autorizzato e verificare entrambi i delta.
5. Sospendere Live e controllare che eventuali modifiche successive non vengano applicate.
6. Importare Excel durante Live; il report deve restare sul file importato e la sottoscrizione chiudersi.
7. Uscire e tornare in Analytics: usare snapshot in memoria, senza letture fino a nuova attivazione.
8. Verificare accessi operatore e Firestore Security Rules; dati aziendali non devono comparire nei file pubblici.
9. Osservare console, log e quote Firestore su almeno 30 minuti con pagina aperta.

## Dipendenze di rilascio
- La PR v1.2 ha come base feature/analytics-v1-1; approvare e unire v1.1 prima di cambiare la base a main.
- La hotfix delle VideoWall resta indipendente e va verificata separatamente.
- Non unire PR in produzione senza collaudo funzionale autenticato e valutazione regole Firestore.