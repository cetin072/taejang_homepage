import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initialStaffGroups,creditOf,cohort} from '../app/assets/monthly-client-simulator.mjs';

test('December staff mix is editable without changing monthly documents or later visits',()=>{
  const common=Object.freeze({year:2026,month:12,severe:20,mildM:2,mildF:0});
  const {rows}=initialStaffGroups(common);
  assert.deepEqual(rows,[[2,2],[0,15],[1,5],[3,0]]);
  const groups=rows.map(([type,n])=>cohort(type,n,5,3,0,{wage:10320}));
  assert.equal(groups.reduce((total,g)=>total+g.n,0),22);
  assert.equal(creditOf(groups,Math.floor).total,41);
  rows[0][1]=0;
  assert.equal(initialStaffGroups(common).rows[0][1],2);
  for(const override of [{month:11},{year:2027},{severe:21},{mildM:3},{mildF:1}]){
    const other={...common,...override};
    const result=initialStaffGroups(other);
    assert.equal(result.asOf,null);
    assert.equal(result.rows.reduce((sum,[,n])=>sum+n,0),other.severe+other.mildM+other.mildF);
  }
});
