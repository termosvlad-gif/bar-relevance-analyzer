import test from 'node:test';
import assert from 'node:assert/strict';
import {scaffoldCitySource,SEO_SCAFFOLD} from '../scripts/bar-restore-collection.mjs';
test('only adds empty SEO scaffold at known FAQ insertion point; idempotent',()=>{
 const original='<main class="at-city-master-v5"><section class="section" id="faq"><h2>FAQ</h2></section></main>';
 const source=scaffoldCitySource(original);
 assert.equal(source.replace(SEO_SCAFFOLD,''),original);
 assert.equal(scaffoldCitySource(source),source);
 assert.throws(()=>scaffoldCitySource('<main><section class="section" id="faq"></section></main>'),/Unsupported/);
 assert.throws(()=>scaffoldCitySource(original.replace('</main>','<section class="section" id="faq"></section></main>')),/Unsupported/);
});
