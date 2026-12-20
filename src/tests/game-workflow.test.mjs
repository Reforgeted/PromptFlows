import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject,starterRoute,compose,publish,draftKey,validateProject,resolvedAssets,resolvedGeneral,inheritanceIssues,nodeVersions,restoreNodeVersion,diffLines} from '../game-model.mjs';
import {resolvedSpecs,validateSpecs,productionErrors,productionLabel,checklistFor} from '../game-spec.mjs';

function route() {
  let id = 0;
  const project = newProject();
  starterRoute(project,() => String(++id),'full');
  project.nodes[0].fields.idea = '海岸巡夜人';
  return project;
}
test('node specifications apply only to the stages that use them',() => {
  const project = route();
  const concept = project.nodes[0];
  const motion = project.nodes.find(node => node.type === 'motion');
  const frames = project.nodes.find(node => node.type === 'frames');
  const alpha = project.nodes.find(node => node.type === 'alpha');
  const delivery = project.nodes.find(node => node.type === 'delivery');
  assert.deepEqual(Object.keys(project.spec),['naming']);
  assert.deepEqual(resolvedSpecs(project,concept).values,{naming:project.spec.naming});
  assert.doesNotMatch(compose(project,concept,{}),/画格宽度|抽帧采样|锚点|动作循环|命名规则/);
  assert.doesNotMatch(compose(project,motion,{}),/抽帧采样|每方向帧数|锚点|动作循环/);
  assert.match(compose(project,frames,{}),/每方向帧数：6/);
  assert.match(compose(project,frames,{}),/抽帧采样频率（帧\/秒）：8/);
  assert.equal(resolvedSpecs(project,delivery).values.width,'64');
  delivery.spec.width = '128';
  assert.ok(validateSpecs(project,delivery).errors.some(text => text.includes('不一致')));
  delivery.spec.width = '';
  assert.equal(validateSpecs(project,delivery).errors.length,0);
  alpha.spec.width = '0';
  assert.ok(validateSpecs(project,delivery).errors.some(text => text.includes('整数')));
});
test('processing requirements and project naming are validated in their own scope',() => {
  const project = route();
  const frames = project.nodes.find(node => node.type === 'frames');
  const delivery = project.nodes.find(node => node.type === 'delivery');
  project.spec.naming = '';
  assert.equal(validateSpecs(project,project.nodes[0]).errors.length,0);
  assert.ok(validateSpecs(project,delivery).errors.some(text => text.includes('命名规则')));
  project.spec.naming = '{asset}_{action}_{direction}_{frame}.png';
  frames.spec.frames = '';
  assert.ok(validateSpecs(project,frames).errors.some(text => text.includes('每方向帧数')));
  frames.spec.frames = '6';
  delivery.spec.format = 'png-rgb';
  assert.ok(validateSpecs(project,delivery).errors.some(text => text.includes('RGBA')));
});
test('previous global values migrate into the first applicable nodes without entering concept prompts',() => {
  const project = route();
  delete project.specScope;
  project.spec = {width:'96',height:'96',fps:'12',order:'S,SW,W,NW,N,NE,E,SE',
    anchorX:'0.5',anchorY:'1',loop:'loop',padding:'2',format:'png-rgba',
    naming:'{asset}_{action}_{direction}_{frame}.png'};
  for (const node of project.nodes) {
    delete node.spec;
    if (node.type === 'motion') node.spec = {frames:'10',duration:'2',loop:'once'};
  }
  validateProject(project);
  const frames = project.nodes.find(node => node.type === 'frames');
  const alpha = project.nodes.find(node => node.type === 'alpha');
  assert.equal(project.specScope,2);
  assert.equal(frames.spec.frames,'10');
  assert.equal(frames.spec.fps,'12');
  assert.equal(alpha.spec.width,'96');
  assert.doesNotMatch(compose(project,project.nodes[0],{}),/96|抽帧|锚点|动作循环/);
  assert.doesNotMatch(compose(project,frames,{}),/锚点|动作循环/);
  assert.deepEqual(validateSpecs(project,project.nodes.find(node => node.type === 'delivery')).errors,[]);
  const before = draftKey(project,project.nodes[0]);
  project.spec.anchorX = '0';
  assert.equal(draftKey(project,project.nodes[0]),before);
});
test('artifact references propagate, acceptance needs a current prompt and becomes stale on upstream edit',() => {
  const project = route();
  for (const node of project.nodes) publish(project,node,{});
  const motion = project.nodes.find(node => node.type === 'motion');
  const delivery = project.nodes.find(node => node.type === 'delivery' && node.object === motion.object);
  motion.production = {state:'returned',checks:[],review:'',items:[
    {id:'record-1',kind:'video',name:'idle_N.mp4',location:'assets/idle/N.mp4',note:'北向'}
  ]};
  assert.match(compose(project,delivery,{}),/assets\/idle\/N.mp4/);
  assert.notEqual(delivery.published.draft,draftKey(project,delivery));
  delivery.production = {state:'accepted',items:[],checks:[],review:''};
  assert.ok(productionErrors(project,delivery,draftKey(project,delivery)).length >= 3);
  delivery.production.items = [{id:'record-2',kind:'atlas',name:'idle.png',location:'assets/idle.png',note:''}];
  publish(project,delivery,{});
  delivery.production.checks = checklistFor(delivery.type).map(([key]) => key);
  delivery.production.review = '方向、透明边缘与画格对齐均已核对。';
  assert.deepEqual(productionErrors(project,delivery,draftKey(project,delivery)),[]);
  delivery.production.basis = draftKey(project,delivery);
  assert.equal(productionLabel(delivery,draftKey(project,delivery)),'已验收');
  project.nodes[0].fields.idea = '红披风巡夜人';
  assert.equal(productionLabel(delivery,draftKey(project,delivery)),'待复核');
  assert.ok(productionErrors(project,delivery,draftKey(project,delivery)).some(text => text.includes('先确认')));
  assert.doesNotThrow(() => validateProject(JSON.parse(JSON.stringify(project))));
});
test('old workflow data opens without adding silent defaults and unfinished production cannot be accepted',() => {
  const project = route();
  delete project.spec;
  for (const node of project.nodes) delete node.spec;
  assert.doesNotThrow(() => validateProject(project));
  const frames = project.nodes.find(node => node.type === 'frames');
  assert.ok(validateSpecs(project,frames).errors.some(text => text.includes('每方向帧数')));
  frames.production = {state:'returned',items:[],checks:[],review:''};
  assert.deepEqual(productionErrors(project,frames,draftKey(project,frames)),['请至少回填一条外部产物。']);
  frames.spec = {width:64};
  assert.throws(() => validateProject(project),/节点数据/);
});

test('project locks and branch overrides determine effective assets and general content',() => {
  const project = route();
  const detail = project.nodes.find(node => node.type === 'detail');
  const motion = project.nodes.find(node => node.type === 'motion' && node.object === '待机');
  const other = project.nodes.find(node => node.type === 'motion' && node.object === '奔跑');
  project.asset.camera = '固定俯视';
  detail.assetOverrides = {camera:'平视'};
  assert.match(compose(project,motion,{}),/相机与视角：平视/);
  assert.doesNotMatch(compose(project,motion,{}),/相机与视角：固定俯视/);
  project.assetLocks = ['camera'];
  assert.match(compose(project,motion,{}),/相机与视角：固定俯视/);
  assert.ok(inheritanceIssues(project,motion).errors.some(text => text.includes('锁定')));
  delete detail.assetOverrides.camera;
  detail.general.frame = '俯视';
  motion.general.frame = '平视';
  motion.generalModes = {frame:'replace'};
  const output = compose(project,motion,{frame:'构图'});
  assert.match(output,/构图：平视/);
  assert.doesNotMatch(output,/构图：俯视/);
  assert.equal(resolvedGeneral(project,other).frame[0].value,'俯视');
  assert.ok(inheritanceIssues(project,motion).warnings.some(text => text.includes('角度不同')));
  motion.generalModes.frame = 'inherit';
  assert.equal(resolvedGeneral(project,motion).frame[0].value,'俯视');
  project.assetLocks = [];
  detail.assetOverrides.camera = '';
  assert.equal(resolvedAssets(project,motion).values.camera,'');
});

test('explicit geometry override suppresses conflicting old values in composed output',() => {
  const project = route();
  const delivery = project.nodes.find(node => node.type === 'delivery');
  delivery.spec.width = '128';
  assert.ok(validateSpecs(project,delivery).errors.some(text => text.includes('不一致')));
  delivery.specOverrides = ['width'];
  assert.equal(validateSpecs(project,delivery).errors.length,0);
  const output = compose(project,delivery,{});
  assert.match(output,/画格宽度（像素）：128/);
  assert.doesNotMatch(output,/画格宽度（像素）：64/);
});
test('node versions preserve editable inputs, restore as draft, and publish monotonically',() => {
  const project = route();
  const node = project.nodes[0];
  publish(project,node,{});
  node.fields.idea = '红披风巡夜人';
  publish(project,node,{});
  assert.deepEqual(nodeVersions(node).map(version => version.version),[1,2]);
  assert.match(nodeVersions(node)[0].text,/海岸巡夜人/);
  restoreNodeVersion(node,nodeVersions(node)[0]);
  assert.equal(node.fields.idea,'海岸巡夜人');
  assert.equal(node.published.version,2);
  assert.notEqual(node.published.draft,draftKey(project,node));
  assert.equal(publish(project,node,{}).version,3);
  assert.deepEqual(nodeVersions(node).map(version => version.version),[1,2,3]);
  assert.doesNotThrow(() => validateProject(JSON.parse(JSON.stringify(project))));
  assert.deepEqual(diffLines('a\nb','a\nc'),[
    {kind:'same',text:'a'},{kind:'remove',text:'b'},{kind:'add',text:'c'}]);
  const legacy = {...node.published};
  delete legacy.input;
  assert.throws(() => restoreNodeVersion(node,legacy),/只保存了文本/);
});
