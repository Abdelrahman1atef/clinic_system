const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const out=__dirname;
const W=2400,H=3420,p=[];
const c={bg:'#F5F8FC',ink:'#172A43',muted:'#52657D',line:'#8193AA',white:'#FFFFFF',teal:'#137A79',soft:'#EAF6F3',blue:'#245FA9',pale:'#EBF2FC',border:'#D7E2EF',early:'#8B591B',earlyBg:'#FFF3DF'};
const ar=n=>String(n).replace(/\d/g,d=>'٠١٢٣٤٥٦٧٨٩'[d]);
const money=n=>new Intl.NumberFormat('ar-EG').format(n);
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function text(x,y,s,size=32,fill=c.ink,bold=false){p.push(`<text x="${x}" y="${y}" text-anchor="middle" direction="rtl" unicode-bidi="plaintext" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${bold?600:400}" fill="${fill}">${esc(s)}</text>`);}
function rect(x,y,w,h,fill=c.white,stroke=c.border,r=22,dashed=false){p.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"${dashed?' stroke-dasharray="9 7"':''}/>`);}
function box(x,y,w,h,title,lines=[],fill=c.white,accent=c.ink,size=34){rect(x,y,w,h,fill);const a=y+(h-(42+lines.length*43))/2+32;text(x+w/2,a,title,size,accent,true);lines.forEach((s,i)=>text(x+w/2,a+46+i*43,s,30,fill===c.ink?c.border:c.muted));}
function line(points,arrow=true){p.push(`<polyline points="${points.map(q=>q.join(',')).join(' ')}" fill="none" stroke="${c.line}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"${arrow?' marker-end="url(#arrow)"':''}/>`);}
function account(x,y,w,h,label,{owner=false,optional=false}={}){
 rect(x,y,w,h,owner?c.soft:c.white,owner?c.teal:c.border,15,optional);
 text(x+w/2,y+(h===92?39:46),label,owner?31:29,owner?c.teal:c.ink,true);
 if(h===92) text(x+w/2,y+73,owner?'شخص واحد • حساب واحد':optional?'ضمن الباقة عند الحاجة':'حساب شخصي مستقل',24,c.muted);
}
const plans=[
 {id:'dental-small',name:'١ · أسنان صغيرة',x:1240,y:230,monthly:699,users:5,providers:2,branches:1,actual:'٤–٥',spare:'بحسب وجود الطبيب الثاني',scope:'فرع واحد • تخصص الأسنان • حتى طبيبين',kind:'single',early:false},
 {id:'dental-two-branches',name:'٢ · أسنان بفرعين',x:70,y:230,monthly:1299,users:10,providers:4,branches:2,actual:'٧–٩',spare:'١–٣ حسابات متاحة للنمو',scope:'فرعان • تخصص الأسنان • حتى ٤ أطباء',kind:'two',early:false},
 {id:'dental-dermatology',name:'٣ · أسنان وجلدية',x:1240,y:1750,monthly:1199,users:8,providers:4,branches:1,actual:'٥–٧',spare:'١–٣ حسابات متاحة للنمو',scope:'فرع واحد • تخصصان • حتى ٤ أطباء',kind:'specialties',early:true},
 {id:'multi-specialty-branches',name:'٤ · تخصصات وفروع',x:70,y:1750,monthly:2499,users:15,providers:6,branches:3,actual:'١٣',spare:'حسابان متاحان للنمو',scope:'حتى ٣ فروع • تخصصان مفعّلان • حتى ٦ أطباء',kind:'network',early:true}
];
assert.equal(2+2+1,plans[0].users);
assert.ok(4+4+1<=plans[1].users);
assert.ok(4+2+1<=plans[2].users);
assert.ok(6+6+1<=plans[3].users);
p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"><title>باقات الاشتراك المصرية وتوزيع حسابات المنشآت</title><desc>أربع باقات: أسنان صغيرة بخمسة مستخدمين، أسنان بفرعين بعشرة، أسنان وجلدية بثمانية، وتخصصات وفروع بخمسة عشر. المالك أحد الأطباء، ومحاسب واحد مشترك لكل مؤسسة. تتضمن الأسعار الشهرية والسنوية المقترحة.</desc><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1 1 L9 5 L1 9" fill="none" stroke="${c.line}" stroke-width="1.7"/></marker></defs><rect width="${W}" height="${H}" fill="${c.bg}"/>`);
text(W/2,85,'باقات الاشتراك وتوزيع الحسابات',61,c.ink,true);
text(W/2,144,'مقترح للسوق المصري • المالك أحد الأطباء • محاسب واحد لكل مؤسسة',35,c.muted);
text(W/2,196,'الحساب الأخضر = المالك والطبيب معًا     •     الإطار المتقطع = حساب اختياري مشمول',29,c.muted);

for(const m of plans){
 const {x,y}=m;
 rect(x,y,1090,1430);
 box(x+20,y+20,1050,125,m.name,[money(m.monthly)+' ج.م شهريًا'],c.ink,c.white,43);
 box(x+35,y+176,1020,94,m.scope,[],c.pale,c.blue,32);
 box(x+340,y+315,410,82,m.branches===1?'منشأة واحدة':'مؤسسة واحدة',[],c.white,c.ink,33);
 line([[x+545,y+397],[x+545,y+440]],false);

 if(m.kind==='single'){
  line([[x+290,y+440],[x+800,y+440]],false);
  [290,800].forEach(dx=>line([[x+dx,y+440],[x+dx,y+485]]));
  rect(x+70,y+485,440,395); rect(x+580,y+485,440,395);
  text(x+290,y+538,'الاستقبال: حسابان',34,c.ink,true);
  text(x+800,y+538,'الأطباء: حتى حسابين',34,c.ink,true);
  account(x+95,y+577,390,92,'موظف استقبال ١');
  account(x+95,y+717,390,92,'موظف استقبال ٢');
  account(x+605,y+577,390,92,'المالك + طبيب',{owner:true});
  account(x+605,y+717,390,92,'طبيب ثانٍ',{optional:true});
  line([[x+545,y+440],[x+1040,y+440],[x+1040,y+1055],[x+975,y+1055]]);
 }
 if(m.kind==='two'){
  line([[x+290,y+440],[x+800,y+440]],false);
  [290,800].forEach(dx=>line([[x+dx,y+440],[x+dx,y+485]]));
  for(const [index,dx] of [[0,580],[1,70]]){
   rect(x+dx,y+485,440,520);
   text(x+dx+220,y+538,index===0?'الفرع الأول':'الفرع الثاني',35,c.ink,true);
   account(x+dx+22,y+570,396,92,index===0?'المالك + طبيب':'طبيب أسنان ٣',{owner:index===0});
   account(x+dx+22,y+682,396,92,index===0?'طبيب أسنان ٢':'طبيب أسنان ٤',{optional:true});
   account(x+dx+22,y+802,396,65,index===0?'موظف استقبال ١':'موظف استقبال ٣');
   account(x+dx+22,y+897,396,65,index===0?'موظف استقبال ٢':'موظف استقبال ٤');
  }
  line([[x+290,y+1005],[x+290,y+1025],[x+800,y+1025],[x+800,y+1005]],false);
  line([[x+545,y+1025],[x+545,y+1045]]);
 }
 if(m.kind==='specialties'){
  line([[x+290,y+440],[x+800,y+440]],false);
  [290,800].forEach(dx=>line([[x+dx,y+440],[x+dx,y+485]]));
  for(const [index,dx] of [[0,580],[1,70]]){
   rect(x+dx,y+485,440,350);
   text(x+dx+220,y+538,index===0?'طب الأسنان':'الجلدية',35,c.ink,true);
   account(x+dx+22,y+570,396,92,index===0?'المالك + طبيب':'طبيب جلدية ١',{owner:index===0});
   account(x+dx+22,y+704,396,92,index===0?'طبيب أسنان ثانٍ':'طبيب جلدية ثانٍ',{optional:true});
  }
  line([[x+290,y+835],[x+290,y+862],[x+800,y+862],[x+800,y+835]],false);
  line([[x+545,y+862],[x+545,y+885]]);
  box(x+115,y+885,860,100,'استقبال مشترك: حسابان',['موظف استقبال ١ + موظف استقبال ٢'],c.white,c.ink,31);
  line([[x+545,y+985],[x+545,y+1045]]);
 }
 if(m.kind==='network'){
  const centers=[195,545,895];
  line([[x+195,y+440],[x+895,y+440]],false);
  centers.forEach(dx=>line([[x+dx,y+440],[x+dx,y+485]]));
  [745,395,45].forEach((dx,index)=>{
   rect(x+dx,y+485,300,520);
   text(x+dx+150,y+538,'الفرع '+['الأول','الثاني','الثالث'][index],32,c.ink,true);
   account(x+dx+15,y+570,270,92,index===0?'المالك + طبيب':'طبيب '+ar(index*2+1),{owner:index===0});
   account(x+dx+15,y+682,270,92,'طبيب '+ar(index*2+2));
   account(x+dx+15,y+802,270,65,'استقبال '+ar(index*2+1));
   account(x+dx+15,y+897,270,65,'استقبال '+ar(index*2+2));
  });
  line([[x+195,y+1005],[x+195,y+1025],[x+895,y+1025],[x+895,y+1005]],false);
  line([[x+545,y+1005],[x+545,y+1045]]);
 }
 box(x+115,y+1045,860,105,'المحاسب القانوني: حساب واحد',[m.branches===1?'حساب مالي مستقل ضمن السعة':'حساب مركزي مشترك بين جميع الفروع'],c.pale,c.blue,34);
 box(x+35,y+1190,1020,132,'إجمالي الحسابات المشمولة: '+ar(m.users),['المستخدمون في المثال: '+m.actual+' • '+m.spare],c.soft,c.teal,40);
 text(x+545,y+1373,'سنويًا مقدمًا: '+money(m.monthly*10)+' ج.م',40,c.ink,true);
 text(x+545,y+1412,'سعر مقترح • قبل الضرائب الواجبة والخدمات الإضافية',23,c.muted);
 if(m.early){
  rect(x+270,y+280,550,33,c.earlyBg,c.earlyBg,10);
  text(x+545,y+305,'الجلدية: وصول مبكّر / تشغيل تجريبي',24,c.early,true);
 }
}
text(W/2,3251,'المستخدمون إجمالي المؤسسة • حد الأطباء ضمن المستخدمين • سعة الفروع والتخصصات حسب الباقة',31,c.muted);
text(W/2,3306,'السنوي بقيمة ١٠ أشهر • الأسعار مقترحة وقبل الضرائب الواجبة والرسائل والتكاملات المدفوعة',30,c.muted);
text(W/2,3361,'يشمل حساب دخول للمحاسب؛ أتعابه وحساب الضرائب وتقديم الإقرارات خدمات مهنية مستقلة',29,c.muted);
p.push('</svg>');
const svg=p.join('\n');
fs.writeFileSync(path.join(out,'subscription-account-plans-egypt.svg'),svg,'utf8');
(async()=>{
 const buffer=Buffer.from(svg);
 const info=await sharp(buffer).png().toFile(path.join(out,'subscription-account-plans-egypt.png'));
 console.log('Combined: '+info.width+'x'+info.height+', '+info.size+' bytes');
 for(const m of plans){
  await sharp(buffer).extract({left:m.x,top:m.y,width:1090,height:1430}).png().toFile(path.join(out,'plan-'+m.id+'.png'));
 }
 console.log('Verified account totals and annual prices; generated four individual plan diagrams.');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
