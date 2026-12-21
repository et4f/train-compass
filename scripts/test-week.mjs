import assert from 'node:assert/strict';
import {combine,weekDates} from './crawl/week-index.mjs';
const dates=weekDates(Date.UTC(2026,11,29));
assert.deepEqual(dates,['20261229','20261230','20261231','20270101','20270102','20270103','20270104']);
const rows=Array.from({length:8000},(_,i)=>({trainNo:'id'+i,code:'G'+i,codes:['G'+i],from:'甲',to:'乙'}));
const extra={trainNo:'D',code:'D941',codes:['D941','D944'],from:'甲',to:'丙'};
const days=dates.map((date,i)=>({date,rows:[1,3,6].includes(i)?[...rows,extra]:rows}));
const {index,daily}=combine(dates,days);
assert.equal(index.length,8001);
assert.deepEqual(index.at(-1).days,[1,3,6]);
assert.equal(index.at(-1).next.departDate,'2027-01-01');
const split=days.map(({date,rows},i)=>({date,rows:[{...rows[0],stops:i?24:22},...rows.slice(1)]}));
const first=combine(dates,split).index[0];
assert.equal(first.stops,22);
assert.equal(first.next.stops,24);
assert.equal(first.next.departDate,'2026-12-30');
assert.deepEqual(index.at(-1).codes,extra.codes);
assert.equal(daily.get('2026-12-29').includes('D'),false);
assert.equal(daily.get('2026-12-30').includes('D'),true);
assert.throws(()=>combine(dates,days.slice(0,-1)),/连续/);
assert.throws(()=>combine(dates,days.toReversed()),/日期/);
for (const [bad,err] of [[[],/数量/],[[...rows,rows[0]],/重复/],[[...rows,{...extra,from:'异站'}],/起终点/]]) {
  assert.throws(()=>combine(dates,[...days.slice(0,6),{date:dates[6],rows:bad}]),err);
}
console.log('通过：跨年、逐日清单、非每日车、变号、缺日、乱序、抓取不足、重复和异线保护');
