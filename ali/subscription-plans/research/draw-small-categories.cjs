const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const W=2180,H=1720,p=[];
const c={bg:'#F5F8FC',ink:'#172A43',muted:'#52657D',line:'#8193AA',white:'#FFFFFF',teal:'#137A79',soft:'#EAF6F3',blue:'#245FA9',pale:'#EBF2FC',border:'#D7E2EF'};
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function text(x,y,s,size=29,fill=c.ink,bold=false){p.push(`<text x="${x}" y="${y}" text-anchor="middle" direction="rtl" unicode-bidi="plaintext" font-family="Segoe UI,Arial,sans-serif" font-size="${size}" font-weight="${bold?600:400}" fill="${fill}">${esc(s)}</text>`);}
function rect(x,y,w,h,fill=c.white){p.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="22" fill="${fill}" stroke="${c.border}" stroke-width="2"/>`);}
function box(x,y,w,h,title,lines=[],fill=c.white,accent=c.ink,size=33){rect(x,y,w,h,fill);const a=y+(h-(40+42*lines.length))/2+32;text(x+w/2,a,title,size,accent,true);lines.forEach((s,i)=>text(x+w/2,a+47+i*42,s,29,fill===c.ink?c.border:c.muted));}
function edge(points,arrow=true){p.push(`<polyline points="${points.map(q=>q.join(',')).join(' ')}" fill="none" stroke="${c.line}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"${arrow?' marker-end="url(#arrow)"':''}/>`);}
p.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img"><title>الفئات الصغيرة الأولى: أسنان، فرعان للأسنان، وأسنان وجلدية</title><desc>حساب عدد الأشخاص الفريدين، مع مالك مشترك بين الفروع وفريق إداري مشترك في المنشأة متعددة التخصصات.</desc><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M1 1 L9 5 L1 9" fill="none" stroke="${c.line}" stroke-width="1.7"/></marker></defs><rect width="${W}" height="${H}" fill="${c.bg}"/>`);
text(1090,80,'الفئات الصغيرة التي سنبني عليها التسعير',50,c.ink,true);
text(1090,137,'عدد الأشخاص الفريدين داخل المؤسسة • المالك يحتسب مرة واحدة • الأعداد لا تتكرر مع الأدوار',29,c.muted);
const xs=[1480,780,80];
xs.forEach(x=>rect(x,190,620,1390));

// Category one.
let x=xs[0];
box(x+18,212,584,120,'١ · عيادة أسنان صغيرة',['فرع واحد • تخصص واحد'],c.ink,c.white,38);
edge([[x+310,332],[x+310,380]]);
box(x+80,380,460,98,'المالك: حساب واحد',[],c.pale,c.blue,33);
edge([[x+310,478],[x+310,534]]);
box(x+45,534,530,235,'فريق الفرع',['طبيب أو طبيبان','موظفا استقبال','موظف حسابات واحد'],c.white,c.ink,36);
edge([[x+310,769],[x+310,831]]);
box(x+45,831,530,151,'مع طبيب واحد: ٥ حسابات',['١ طبيب + ٢ استقبال + ١ حسابات + ١ مالك'],c.soft,c.teal,35);
box(x+45,1026,530,151,'مع طبيبين: ٦ حسابات',['٢ أطباء + ٢ استقبال + ١ حسابات + ١ مالك'],c.soft,c.teal,35);
box(x+45,1230,530,145,'سعة مقترحة: ٦ مستخدمين',['تغطي الحالتين في فئة واحدة'],c.pale,c.blue,35);
text(x+310,1438,'المسار: أسنان + حجز + زيارة + حسابات',28,c.muted);
text(x+310,1490,'بدون تكرار حساب المالك إذا كان طبيبًا',27,c.muted);

// Category two: the owner is a shared user, with two distinct branch accountants.
x=xs[1];
box(x+18,212,584,120,'٢ · مركز أسنان بفرعين',['مؤسسة واحدة • تخصص واحد'],c.ink,c.white,38);
edge([[x+310,332],[x+310,380]]);
box(x+80,380,460,98,'مالك واحد للفرعين',[],c.pale,c.blue,33);
edge([[x+310,478],[x+310,511]],false);
edge([[x+162,511],[x+458,511]],false);
[162,458].forEach(dx=>edge([[x+dx,511],[x+dx,554]]));
box(x+22,554,280,242,'الفرع الأول',['١ أو ٢ أطباء','٢ استقبال','١ حسابات'],c.white,c.ink,32);
box(x+318,554,280,242,'الفرع الثاني',['١ أو ٢ أطباء','٢ استقبال','١ حسابات'],c.white,c.ink,32);
text(x+310,855,'المالك مشترك؛ موظف حسابات لكل فرع',28,c.muted);
box(x+45,902,530,129,'طبيب بكل فرع: ٩ حسابات',['٢ أطباء + ٤ استقبال + ٢ حسابات + ١ مالك'],c.soft,c.teal,34);
box(x+45,1070,530,129,'طبيبان بكل فرع: ١١ حسابًا',['٤ أطباء + ٤ استقبال + ٢ حسابات + ١ مالك'],c.soft,c.teal,34);
box(x+45,1250,530,145,'سعة مقترحة: ١٢ مستخدمًا',['مشتركة بين الفرعين'],c.pale,c.blue,35);
text(x+310,1455,'ملف مرضى موحّد + صلاحيات لكل فرع',28,c.muted);
text(x+310,1507,'محاسب مركزي واحد: الإجمالي ٨ أو ١٠',27,c.muted);

// Category three: the front desk, accounting and ownership are shared.
x=xs[2];
box(x+18,212,584,120,'٣ · أسنان وجلدية',['افتراض المثال: فرع واحد'],c.ink,c.white,38);
edge([[x+310,332],[x+310,380]]);
box(x+45,380,530,180,'فريق إداري مشترك',['٢ استقبال + ١ حسابات + ١ مالك','إجمالي الإدارة: ٤ حسابات'],c.pale,c.blue,35);
edge([[x+310,560],[x+310,605]],false);
edge([[x+162,605],[x+458,605]],false);
[162,458].forEach(dx=>edge([[x+dx,605],[x+dx,650]]));
box(x+22,650,280,135,'طب الأسنان',['١ أو ٢ أطباء'],c.white,c.ink,32);
box(x+318,650,280,135,'الجلدية',['١ أو ٢ أطباء'],c.white,c.ink,32);
box(x+45,861,530,151,'طبيب لكل تخصص: ٦ حسابات',['٢ أطباء + ٤ حسابات إدارية'],c.soft,c.teal,35);
box(x+45,1056,530,151,'طبيبان لكل تخصص: ٨ حسابات',['٤ أطباء + ٤ حسابات إدارية'],c.soft,c.teal,35);
box(x+45,1250,530,145,'سعة مقترحة: ٨ مستخدمين',['مساران سريريان + إدارة مشتركة'],c.pale,c.blue,35);
text(x+310,1455,'ملف مريض واحد + سجل لكل تخصص',28,c.muted);
text(x+310,1507,'التمريض والفنيون يضافون عند تحديدهم',27,c.muted);

text(1090,1643,'هذه فئات تقييم أولية • الحسابات تفترض أشخاصًا مختلفين • التمريض غير مضاف لعدم تحديده في الأمثلة',29,c.muted);
text(1090,1691,'إذا كان المالك هو أحد الأطباء، ينخفض عدد الحسابات المطلوبة بواحد',28,c.muted);
p.push('</svg>');
const svg=p.join('\n');
fs.writeFileSync(path.join(__dirname,'small-categories-refined.svg'),svg);
sharp(Buffer.from(svg)).png().toFile(path.join(__dirname,'small-categories-refined.png')).then(info=>console.log(JSON.stringify(info))).catch(e=>{console.error(e.message);process.exitCode=1;});
