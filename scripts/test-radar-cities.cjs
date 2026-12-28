const assert = require('node:assert/strict');
const project = require('../radar.js');
const pack = require('../data/app.json');
for (const original of [pack,pack.previous].filter(Boolean)) {
  const before=JSON.stringify([original.stations,original.cities,original.geo]);
  const d=project(original);
  assert.deepEqual(Object.values(d.cities).flat().sort(),Object.keys(original.stations).sort());
  for(const [code,[name,city]] of Object.entries(d.stations)) {
    assert.equal(original.stations[code][0],name);
    assert.ok(d.cities[city].includes(code));
    if(city!==original.stations[code][1]) assert.ok(d.geo[city],city);
  }
  assert.equal(JSON.stringify([original.stations,original.cities,original.geo]),before);
  assert.equal(d.trains,original.trains);
  for(const [name,city] of Object.entries({
    东乡:'抚州',万年:'上饶',双堆集:'淮北',黄骅东:'沧州',巴彦浩特:'阿拉善',
    石城:'丹东',石城东:'赣州',东兴:'包头',东兴市:'防城港',梅江:'秀山',太白:'遵义',
    铁佛寺:'丹东',姜家:'绥化',铜鼓溪:'昭通',南峧:'长治',高谷:'彭水'
  })) {
    const row=Object.values(d.stations).find(([n])=>n===name);
    if(row) assert.equal(row[1],city,name);
  }
  for(const [old,city] of d.redirects) assert.ok(!d.cities[old] && d.cities[city]);
  console.log('通过城市索引',Object.keys(d.stations).length,'站',Object.keys(d.cities).length,'组');
}
const fake=project({stations:{ABC:['石城','其他'],WWG:['新站名','其他']}});
assert.deepEqual(fake.cities.其他,['ABC','WWG']);
