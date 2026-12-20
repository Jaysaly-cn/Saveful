const test = require('node:test');
const assert = require('node:assert/strict');
const maps = require('../src/lib/mapKit.ts');

test('coordinate and shared link parsing uses latitude then longitude, ignores viewport centers', () => {
  for (const text of ['30.25，120.1', 'geo:30.25,120.1', 'https://maps.google.com/?q=30.25%2C120.1',
      'https://www.google.com/maps/place/pin/data=!3d30.25!4d120.1']) {
    assert.equal(maps.coordinates(text).lon, 120.1);
  }
  for (const bad of ['91,0', '30,183', '120,30', 'https://maps.google.com/@1.0,2.0,16z', '1 London Road'])
    assert.equal(maps.coordinates(bad), null);
});

test('place selection keeps source identity and deduplicates the same place', () => {
  const paris = {name:'Louvre',kind:'place',address:'',city:'Paris'};
  const list = maps.inputs({id:77,title:'Walk',source_version:'v1',travel:{stops:[{...paris,id:'east'}]},
    entities:[paris,{name:'Film',kind:'media'},{...paris,city:'Abu Dhabi'}],entries:[]});
  assert.equal(list.length,2);
  assert.equal(list[0].index,'east');
  assert.equal(list[0].version,'v1');
  assert.equal(list[1].address,'Abu Dhabi');
});

test('local names and alternate terms remain tied to the correct travel day', () => {
  const entries = [{ id:'a', kind:'place', fields:{original_name:'春熙路 & 太古里'} }];
  const list = maps.inputs({id:5, title:'Weekend', entries, entities:[], travel:{stops:[
    {name:'Shopping', id:'a', day:1, city:'Chengdu'}, {name:'Museum', id:'b', day:2, city:'Chengdu'},
    {name:'Museum', id:'c'}, {name:'Tower', id:'d', city:'Chengdu'}]}});
  assert.deepEqual(maps.terms(list[0]),['春熙路','太古里']);
  assert.equal(maps.placeQuery(list[0], '太古里'), '太古里 Chengdu');
  assert.deepEqual(list.map(p => p.day), [1,2,2]);
});

test('nearby pins remain tappable without changing source coordinates', () => {
  const pins = [{x:290,y:125}, {x:301,y:125}, {x:70,y:200}, {x:76,y:201}];
  const spread = maps.spreadPins(pins,360,318);
  assert.equal(pins[1].x,301);
  for (const [i, p] of spread.entries()) {
    assert.ok(p.x <= 294 || p.y >= 146);
    for (const other of spread.slice(0,i)) assert.ok(Math.hypot(other.x-p.x,other.y-p.y)>=41);
  }
});

test('downloaded streets, pins and walking legs agree at phone width', () => {
  for (const pack of [require('../assets/hangzhou.json'), require('../assets/london.json')]) {
    const {points, area} = pack;
    assert.equal(area.tiles.length,area.width * area.height);
    assert.equal(area.walk.legs.length,points.length-1);
    assert.ok(area.walk.line.length > 10);
    assert.ok(!maps.sameOrder(points,points.slice().reverse()));
    const camera=maps.fit(area,points,320,300);
    for (const p of points) {
      const pos=maps.project(area,p.lon,p.lat);
      assert.ok(pos.x >= 0 && pos.y >= 0 && pos.x < area.width*1024 && pos.y < area.height*1024);
      assert.ok(Math.abs(pos.x-camera.x)*camera.scale < 140);
      assert.ok(Math.abs(pos.y-camera.y)*camera.scale < 130);
    }
  }
});
