# TechLab Analytics v1.2 + VideoWall realtime — release candidate

Branch: release/analytics-v1-2-videowall-hotfix

## Scopo
- Unisce la pagina Analytics con il Live incrementale e le tre VideoWall ottimizzate.
- Nessun cambiamento ai dati, alle scritture Firestore o a main.
- Gli aggiornamenti alle lavorazioni vengono ricevuti con onSnapshot anziché letture integrali periodiche.
- Mantiene l'importazione Excel come alternativa.

## Verifiche da completare prima del merge
1. Aprire il deploy di preview specifico di questo branch con Manager/Head Tech.
2. Verificare VideoWall 1, 2 e 3; confrontare KPI con main.
3. In Analytics attivare Live e verificare un record aggiunto/modificato senza nuovo refresh.
4. In Analytics importare Excel durante Live: il listener deve sospendersi.
5. Verificare uno stato di rete offline/cache e il ritorno online.
6. Misurare nella console Firebase le letture del progetto a riposo prima/dopo (evitare interpretazioni da una singola giornata).
7. Verificare le Firestore Security Rules **effettivamente distribuite**, in particolare i privilegi di lettura della collection repairs; controllo UI dei ruoli NON è sufficiente.
8. Verificare che il repo pubblico non contenga file aziendali o dati di lavorazioni; la dashboard HTML è statica e non include dati.
9. Verificare build, browser console e report con dati effettivi su questo branch unificato.

## Limiti noti
- La sottoscrizione iniziale di ogni VideoWall/Analytics legge tutte le repairs; non zero letture.
- Riconnessioni, più tab/client possono causare nuove query e consumo aggiuntivo.
- Non è ancora una soluzione con aggregati server-side; riduce soprattutto polling periodico.
- La raccolta repair dalle altre sezioni TechLab non è ancora stata ottimizzata.
- La sincronizzazione è stata testata separatamente dall'utente nelle anteprime precedenti, non ancora su questa release combinata.
- La repository non contiene un firestore.rules, quindi le regole LIVE non sono verificabili direttamente dal codice sorgente.

## Rilascio
PR in bozza verso main. Nessun merge o deploy di produzione senza autorizzazione esplicita e checklist completata.