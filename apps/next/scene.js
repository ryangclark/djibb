// Draw at two display pixels per texel to keep the snow and silhouettes crisp.
const canvas = document.querySelector('canvas');
const ctx = canvas.getContext('2d');
const rect = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
};
let seed = 42;
const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const sky = ctx.createLinearGradient(0, 0, 0, 68);
['#101731','#273b68','#516b9a','#ea99a0','#ffbd8c'].forEach((c,i) => sky.addColorStop(i/4,c));
rect(0,0,184,86,sky);
for (let i=0; i<85; i++) {
    const x=random()*184, y=random()*43;
    rect(x,y,1,1,'#fffce6aa');
    if (i%12 === 0) {
        rect(x-1,y,3,1,'#fffbe599');
        rect(x,y-1,1,3,'#fffbe599');
    }
}
for(let i=-6;i<=6;i++) {
    const r=Math.round(Math.sqrt(39-i*i));
    rect(126-r,21+i,2*r+1,1,'#fff6ce');
}
for(let x=0;x<184;x++) {
    const y=48+Math.sin(x/17)*7+Math.abs(x%39-20)*.68;
    rect(x,y,1,36,'#575987');
    rect(x,y,1,2,'#c09bb3');
    rect(x,58+Math.cos(x/14)*5+random()*3,1,32,'#313e68');
}
function pine(x,y,h,c,snow) {
    rect(x-1,y-h,2,h,c);
    for(let tier=0;tier<4;tier++) {
        const top=y-h+tier*h*.17;
        for(let i=0;i<h*(.28+tier*.055);i++) {
            const r=Math.floor(i*.46+random());
            rect(x-r,top+i,2*r+1,1,c);
            if(snow && i>2 && random()>.45) rect(x-r,top+i,r,1,snow);
        }
    }
}
for(let x=0;x<184;x+=3) pine(x,68,9+random()*21,'#202e54');
for(let x=0;x<184;x++) rect(x,65+5*Math.sin(x/30),1,28,'#98aed3');
for(const x of [8,22,45,151,176]) pine(x,72,29+random()*18,'#112342','#48648d');
// Log cabin
rect(72,53,44,17,'#65383b');
for(let y=55;y<70;y+=3) rect(72,y,44,1,'#422738');
rect(101,36,5,12,'#65383b');
rect(100,35,7,2,'#fae2db');
for(let i=0;i<17;i++) {
    rect(85-i,39+i,25+2*i,1,'#7785b0');
    rect(85-i,39+i,2*i+1,1,'#7c4140');
    rect(83-i,38+i,4,1,'#ffe4d9');
    rect(85+i,38+i,3,1,'#ffe4d9');
}
rect(86,38,25,2,'#ffe4d9');
rect(102,54,26,2,'#344365');
rect(82,59,6,11,'#2b2032');
for(const x of [75,91,103,111,84]) {
    const y=x===84?50:59;
    rect(x-1,y-1,6,7,'#aa573b');
    rect(x,y,4,5,'#ffbb56');
    rect(x,y,3,3,'#fff4a3');
    rect(x+2,y,1,5,'#bb633d');
}
for(let i=0;i<13;i++) rect(102+Math.sin(i*.52)*2-i*.42,32-i,3+Math.floor(i/3),2,'#ffcfd534');
for(let x=0;x<184;x++) rect(x,72+Math.cos(x/19)*4,1,18,'#586f9c');
for(let i=0;i<14;i++) rect(83-i*.8+Math.sin(i/3)*4,70+i,5+i,1,'#e5bb95');
for(const x of [0,16,33,142,164,182]) pine(x,87,34+random()*32,'#08152a','#273f64');
for(let i=0;i<85;i++) rect(random()*184,random()*86,1,1,'#e5f3ffac');
