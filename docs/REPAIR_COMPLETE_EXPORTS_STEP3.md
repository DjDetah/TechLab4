# TechLab4 — Roadmap 28/11, passaggio 3: esportazioni complete e affidabili

Base: PR #10 (correzione date, Draft). Questa fase risolve esclusivamente i problemi di esportazione già individuati.

## Dati verificati il 28/11/2026
- Estratti in sola lettura: 4.383 lavorazioni, 88 pagine, 30.456 eventi, 9 stati, 10 categorie.
- JSON integrale TechLab4_FULL_20261128.json (9.062.782 byte), CSV analitico (4.500.187 byte), Excel TechLab4_Estrazione_Completa_2026-11-28.xlsx.
- Questi file rappresentano uno snapshot del 28 novembre, non una sincronizzazione in tempo reale.
- Il JSON conserva fotografie, ID e strutture annidate; il CSV non include le fotografie. La cronologia ha un CSV separato.
- Due difetti esportazione app: i vecchi link data:/encodeURI fragili e la mancata distinzione tra esportazione pagina e archivio completo.

## Correzioni circoscritte
1. Rimane invariata l'esportazione Manager JSON già prevista dalla PR #9: avvio manuale, conferma, conteggi prima/dopo, 200 documenti/pagina e soglia massima 6.000.
2. Sul JSON verificato e già caricato in memoria vengono generati separatamente CSV completo lavorazioni e CSV cronologia. Nessun nuovo accesso Firestore.
3. CSV completo: una riga per ID, con ogni stato, date originali ISO/UTC, note, ricambi, RMA, assegnazioni e staging. Foto conservate nel JSON.
4. Cronologia CSV: ogni evento con ID, ordine, stato, data, payload originale JSON. Nessuna rimozione dei duplicati storici.
5. I CSV preesistenti della tabella (solo pagina) e di Analytics (dataset caricata) usano Blob invece di link data:/encodeURI. Nessun cambiamento del loro perimetro.
6. Nessuna scrittura, correzione retroattiva, riattivazione VideoWall o migrazione DB.

## Limiti già noti e verifiche
- Un conteggio prima/dopo non garantisce una snapshot atomica di documenti modificati contemporaneamente. Non dichiarare atomicità.
- parseRepairArchive richiede schema valido, totale corrispondente e ID non duplicati. Un campo cronologia con struttura non prevista interrompe il CSV invece di omettere eventi.
- Collaudo: usare il JSON del 28/11 già disponibile, verificare 4.383 righe lavorazioni e 30.456 righe eventi; confermare conservazione note, date e fotografie nel JSON.
- La funzione CSV della tabella esporta solo la pagina attuale; non spacciarla per estrazione globale.
- Nessun accesso a Firestore in questo collaudo di sviluppo, nessun merge main; un solo push per controllare la build senza moltiplicare deploy Vercel.

