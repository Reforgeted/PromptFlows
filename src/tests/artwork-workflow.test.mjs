import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {modulesFor,newArtworkProject,newArtworkNode,termSnapshot,missingModules,composeArtwork,connectionError,styleEditError,copyReady} from '../artwork-model.mjs';

const spec = JSON.parse(readFileSync(new URL('../artwork-spec.json',import.meta.url),'utf8'));
const terms = [];
for (const type of Object.keys(spec.types)) {
  for (const module of modulesFor(spec,type)) {
    for (const [index,[zh,en]] of module.terms.entries()) {
      const seed_key = module.scope+':'+index;
      if (!terms.some(term => term.seed_key === seed_key)) terms.push({id:terms.length+1,seed_key,zh,en});
    }
  }
}
const node = (type,id) => newArtworkNode(spec,terms,type,id,id,{x:0,y:0});
const style = (node,index=0) => {node.fields.style.terms = [termSnapshot(terms.find(term => term.seed_key === 'style:'+index))];};

test('all original artwork types share the style anchor and have distinct document modules',() => {
  assert.equal(modulesFor(spec,'character').length,8);
  assert.equal(modulesFor(spec,'item').length,7);
  assert.equal(modulesFor(spec,'effect').length,8);
  for (const type of Object.keys(spec.types)) assert.equal(modulesFor(spec,type)[0].scope,'style');
  const character = node('character','a');
  assert.deepEqual(missingModules(spec,character).map(module => module.key),['style','identity','negative']);
  assert.ok(Object.values(character.fields).every(value => !value.terms.length && !value.zh && !value.en));
});

test('prompt is bilingual with style first, custom input, and separate negative constraints',() => {
  const character = node('character','a');
  style(character);
  character.fields.identity.zh = '年轻剑士';
  character.fields.identity.en = 'young swordsman';
  character.fields.negative.terms = [termSnapshot(terms.find(term => term.seed_key === 'character.negative:1'))];
  assert.equal(missingModules(spec,character).length,0);
  const en = composeArtwork(spec,character,'en');
  assert.ok(en.positive.startsWith(terms[0].en));
  assert.ok(en.positive.includes('young swordsman'));
  assert.ok(en.negative.includes('extra fingers'));
  assert.ok(!en.positive.includes('extra fingers'));
  assert.ok(composeArtwork(spec,character,'zh').positive.includes('年轻剑士'));
});

test('cross-type connections require identical complete style and connected style edits are guarded',() => {
  const project = newArtworkProject();
  const a = node('character','a'), b = node('effect','b'), c = node('item','c');
  project.nodes = [a,b,c];
  assert.ok(connectionError(project,a,b));
  style(a);style(b);style(c,1);
  assert.equal(connectionError(project,a,b),'');
  assert.ok(connectionError(project,a,c));
  project.edges.push({from:'a',to:'b'});
  assert.ok(connectionError(project,b,a));
  const edited = structuredClone(a);
  style(edited,1);
  assert.ok(styleEditError(project,edited));
  project.edges = [];
  assert.equal(styleEditError(project,edited),'');
});

test('global style snapshots and copying after style and subject, with classified polarity',() => {
  const anchor = terms.find(term => term.seed_key === 'style:0');
  const character = newArtworkNode(spec,terms,'character','name','id',{x:0,y:0},anchor);
  assert.equal(copyReady(spec,character),false);
  character.fields.identity.zh = '剑士';
  character.fields.identity.en = 'swordsman';
  character.fields.identity.opposite = {zh:'盔甲',en:'armor',terms:[]};
  assert.equal(copyReady(spec,character),true);
  const result = composeArtwork(spec,character,'en');
  assert.match(result.negative,/armor/);
  assert.doesNotMatch(result.positive,/armor/);
  assert.match(result.classified,/角色身份锚点：armor/);
  assert.doesNotMatch(result.classified,/当前造型/);
});
