import test from 'node:test';
import assert from 'node:assert/strict';
import {semanticPlacementHints} from '../scripts/bar-semantic-placement.mjs';
const blocks=[{id:'title',zones:['title'],fragment:'<title>Аренда авто</title>'},{id:'conditions',zones:['text','headings'],fragment:'<p>Депозит и кредитная карта</p>'},{id:'prices',zones:['text','headings'],fragment:'<p>Цена за сутки</p>'},{id:'faq',zones:['text','headings'],fragment:'<p>Депозит</p>'}];
const row=(key,zone='text',action='add',forms=[])=>({id:key+zone,key,term:key,zone,action,forms});
test('suggests exact topic-compatible blocks without auto approval',()=>{
 const r=semanticPlacementHints([row('депозит'),row('стоимость'),row('renault clio')],blocks);
 assert.equal(r[0].candidates[0].blockId,'conditions');assert.equal(r[1].candidates[0].blockId,'prices');assert.equal(r[2].state,'no-evidence');assert.equal(r[0].approved,undefined);
});
test('does not route locked anchors/H1 or invented reductions into FAQ',()=>{
 const r=semanticPlacementHints([row('депозит','anchors'),row('аренда','h1'),row('стоимость','text','reduce'),row('кредитный','text','reduce',['кредитная карта'])],blocks);
 assert.equal(r[0].state,'locked-zone');assert.equal(r[1].state,'locked-zone');assert.equal(r[2].state,'no-evidence');assert.equal(r[3].candidates[0].blockId,'conditions');
});
test('markup and raw scripts do not become topical evidence',()=>{
 const r=semanticPlacementHints([row('renault clio','text','reduce')],[{id:'faq',zones:['text'],fragment:'<p data-x="renault clio">Text</p><script>renault clio</script>'}]);assert.equal(r[0].state,'no-evidence');
});
