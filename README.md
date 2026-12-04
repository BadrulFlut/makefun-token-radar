# Token Radar

An entry for make.fun's "Build the best token launch radar" bounty (token-radar-01).

`main.ts` reads the sealed DefiLlama snapshot, prices every protocol that records no token against the
traded tokens of its own category, and writes `board.json`, the dashboard's `data.js`, the page, its
screenshots and `dossier.json`.

    implied = TVL x category multiple x momentum x runway x structure x reach

The category multiple is the median market cap / TVL of the snapshot's traded tokens in that category,
blended with the market median; momentum, runway and reach come from the protocol's own 7-day change,
listing date and chains. Each row carries a farm plan whose steps state their cost and time.

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
