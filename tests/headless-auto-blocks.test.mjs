import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverCommercialBlocks,automaticMarkupIntact} from '../scripts/bar-auto-blocks.mjs';
import {immutableSlicesIntact} from '../scripts/bar-quantitative-plan.mjs';
const ids=['why','conditions','prices','classes','pickup','documents','booking-steps','routes','useful','seo-text','faq'];
const section=id=>'<section id="'+id+'" class="section"><h2>'+id+'</h2><p>Test 27 € <a href="#catalog">Select</a></p></section>';
const html='<html><head><title>Rental</title><script>var t="<section id=why>";</script></head><body><main class="wrap at-city-master-v5"><section id="catalog"><lr-whitelabel country="109"></lr-whitelabel></section>'+ids.map(section).join('')+'</main></body></html>';
test('discovers exactly twelve byte-identical city fragments; leaves catalog protected',()=>{
 const map=discoverCommercialBlocks(html,{protectedFragments:['id="catalog"']});
 assert.deepEqual(map.blocks.map(x=>x.id),['title',...ids]);assert.equal(map.blocks[1].fragment,section('why'));
 assert.ok(map.blocks.every(b=>b.preserveMarkup));assert.ok(map.blocks.slice(1).every(b=>b.zones.includes('anchors')&&b.editableAnchorText));
 assert.equal(immutableSlicesIntact(html,html.replace('Rental','Car rental'),map.blocks),true);
});
test('fails closed for unknown templates, missing or duplicate sections and interactive editable content',()=>{
 assert.throws(()=>discoverCommercialBlocks(html.replace('at-city-master-v5','unknown')),/Unsupported/);
 assert.throws(()=>discoverCommercialBlocks(html.replace(section('why'),'')),/missing or duplicate/);
 assert.throws(()=>discoverCommercialBlocks(html.replace(section('why'),section('why')+section('why'))),/missing or duplicate/);
 assert.throws(()=>discoverCommercialBlocks(html.replace('Test 27','<input>Test 27')),/Interactive/);
 assert.throws(()=>discoverCommercialBlocks(html,{protectedFragments:['<h2>why</h2>']}),/protected/);
});
test('automatic mode protects tags, links, numbers, and fixed bytes',()=>{
 const blocks=discoverCommercialBlocks(html).blocks;
 assert.equal(automaticMarkupIntact(html,html.replace('Test 27','Rental 27')),true);
 for(const candidate of [html.replace('27 €','99 €'),html.replace('href="#catalog"','href="/elsewhere"'),html.replace('<h2>why','<h3>why').replace('why</h2>','why</h3>'),html.replace('country="109"','country="110"')])assert.equal(immutableSlicesIntact(html,candidate,blocks),false);
 assert.equal(immutableSlicesIntact(html,html.replace('var t=','var changed='),blocks),false);
 assert.equal(immutableSlicesIntact(html,html.replace('Select','Book'),blocks),true);
 const legacy=blocks.map(b=>({...b,editableAnchorText:false}));assert.equal(immutableSlicesIntact(html,html.replace('Select','Book'),legacy),false);
 const mixed=blocks.map(b=>b.id==='why'?{...b,editableAnchorText:false}:b);assert.equal(immutableSlicesIntact(html,html.replace('Select','Book'),mixed),false);
 const outside=html.replace('<body>','<body><a href="/fixed">Fixed link</a>');assert.equal(immutableSlicesIntact(outside,outside.replace('Fixed link','Changed link'),discoverCommercialBlocks(outside).blocks),false);
});
