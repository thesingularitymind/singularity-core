#!/usr/bin/env bash
# Builds push-package/ : exactly what would be pushed. Does NOT commit, push or deploy anything.
set -euo pipefail; cd "$(dirname "$0")"; OUT=push-package
rm -rf $OUT && mkdir -p $OUT/mind-daily/{src,lib,config,data,test}
cp src/*.js $OUT/mind-daily/src/; cp lib/*.js $OUT/mind-daily/lib/; cp config/mind.json $OUT/mind-daily/config/; cp data/seeds.json $OUT/mind-daily/data/
cp -r mocks-idea $OUT/mind-daily/test/mocks; cp data/live-journal-copy.json $OUT/mind-daily/test/chain-copy.json
cp dryrun/run-all-offline.sh $OUT/mind-daily/test/run-offline.sh; sed -i 's#mocks-idea#test/mocks#; s#data/live-journal-copy.json#test/chain-copy.json#g; s#cd "$(dirname "$0")/.."#cd "$(dirname "$0")/.."#' $OUT/mind-daily/test/run-offline.sh
cp IDENTITY.md CAPABILITIES.md $OUT/mind-daily/; cp config/capabilities.json $OUT/mind-daily/config/; cp package-lock.json $OUT/mind-daily/
node -e 'const p=require("./package.json");p.engines={node:">=20"};p.scripts={start:"node src/run.js --data /data --chain rpc --hydrate-site --publish",test:"bash test/run-offline.sh"};delete p.scripts.daily;require("fs").writeFileSync(process.argv[1],JSON.stringify(p,null,2)+"\n")' $OUT/mind-daily/package.json
node -e 'const j=require("./railway.service.json");delete j._note;require("fs").writeFileSync(process.argv[1],JSON.stringify(j,null,2)+"\n")' $OUT/mind-daily/railway.json
printf 'node_modules\n.env\n*.key\ndata/*\n!data/seeds.json\n' > $OUT/mind-daily/.gitignore
cp site-patch/mind-articles.diff $OUT/singularity-site-mind-articles.diff
(cd $OUT/mind-daily && find . -type f | sort > ../FILES-mind-daily.txt)
echo built; cat $OUT/FILES-mind-daily.txt | wc -l
