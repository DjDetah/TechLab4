## Compatibilità con il JSON RAW effettivo del 28 novembre

La verifica offline del file già presente in Library ha confermato il formato sorgente: `techlab-firestore-full-raw-v1`, con `documents` e mappe di valori tipizzati `fields`. Non è identico allo schema applicativo `techlab-repairs-archive-v1`, perciò il primo collaudo sintetico (47 test) non bastava a dichiararlo importabile.

Questa correzione ammette entrambi i formati: il file RAW completo del 28 novembre viene **decodificato solo in memoria** in 4.383 lavorazioni per Analytics, Ricambi e CSV Completi. È richiesto `meta.scopeComplete=true`, collezione `repairs`, contatore documenti coerente, timestamp di estrazione valido e tutti gli ID univoci. L'origine RAW rimane immutata, incluse foto/Base64, cronologia e metadati originali.

La decodifica ricorsiva dei tipi Firestore REST (`timestampValue`, `arrayValue`, `mapValue`, ecc.) conserva i timestamp di origine come stringhe UTC, senza inventare correzioni storiche. I tipi sconosciuti producono errore invece di perdere contenuti.

**Verifica locale sul JSON reale:** `format=techlab-firestore-full-raw-v1`, `meta.documents=4383`, 4.383 ID univoci, 30.456 eventi, `meta.scopeComplete=true`. Nessuna query Firestore; nessun dato dell'archivio è stato caricato nel repository o nella preview Vercel. Per i test CI vengono utilizzati solo dati sintetici.

I dati reali non vengono riportati nei test o nei log. Il JSON RAW rimane il file di riferimento della migrazione, senza alterazioni.
