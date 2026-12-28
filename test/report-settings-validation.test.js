'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {validateObject}=require('../utils/validate');
test('report accent color accepts only valid CSS hex lengths',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../routes/report-settings.js'),'utf8');
 const match=source.match(/accent_color: \{ type: 'string', trim: true, pattern: (\/[^\n]+\/)/);
 assert.ok(match);
 const pattern=new RegExp(match[1].slice(1,-1));
 for(const color of ['#abc','#abcd','#abcdef','#abcdef12']) assert.ok(validateObject({accent_color:color},{accent_color:{type:'string',pattern}}).value);
 for(const color of ['#abcde','#abcdef0','#ggg']) assert.ok(validateObject({accent_color:color},{accent_color:{type:'string',pattern}}).error);
});
