// Decorative coordinates describe the welfare diagram. Only catalog programs
// have route geometry. Directory counts use topic buttons without invented coordinates for agencies.
const origin = {x:876,y:534};
const districts = [
  {id:'aid', name:'장학·학자금', icon:'wallet', x:464,y:326, grid:[350,361], shape:'M282 254Q285 225 318 220L543 207Q578 205 603 223L662 280V411Q662 441 632 445H314Q279 444 274 408L265 316Q265 293 282 254Z'},
  {id:'wellness', name:'마음·건강', icon:'heart', x:874,y:294, grid:[771,286], shape:'M706 225Q709 172 754 170L981 164Q1028 165 1038 208L1045 365Q1041 414 1002 420L755 423Q705 418 702 380Z'},
  {id:'learning', name:'진로·일경험', icon:'book', x:1267,y:329, grid:[1137,355], shape:'M1094 229Q1116 202 1160 204L1356 211Q1406 213 1439 257L1460 291L1452 401Q1449 446 1404 455L1164 436Q1119 430 1095 396L1073 352V267Z'},
  {id:'activity', name:'활동·공모전', icon:'sparkles', x:484,y:730, grid:[366,721], shape:'M281 649Q288 615 323 609L588 584Q625 583 657 603L690 629L709 805Q711 843 674 859L629 877L332 866Q299 863 281 832L259 781Z'},
  {id:'academic', name:'학사·학적', icon:'cap', x:888,y:822, grid:[778,827], shape:'M758 756Q772 716 811 714H991Q1034 714 1045 758L1052 856Q1055 915 1003 931L792 924Q754 918 738 875L723 837Z'},
  {id:'campus', name:'캠퍼스 생활', icon:'building', x:1267,y:730, grid:[1148,718], shape:'M1132 615Q1151 594 1182 590L1394 598Q1439 598 1456 638L1466 772Q1465 797 1444 819L1412 854Q1390 871 1360 869L1132 861Q1102 860 1084 831L1068 792L1084 670Z'}
];

const lanes = [
  'M-200 294H107Q165 294 185 259L219 190', 'M115 132V241Q115 278 85 306L36 353V520',
  'M297 184L313 256Q321 272 350 272H524Q564 272 587 297L673 382',
  'M305 270L296 344Q295 373 321 382H534Q587 385 627 420L682 464',
  'M493 211L470 262Q458 288 459 312V384M559 257V365Q559 394 545 414L504 448',
  'M764 106L777 229Q781 254 800 270L881 329V426',
  'M680 318H1007Q1038 318 1058 313M933 107V270Q933 301 961 325L1007 377V421',
  'M692 388H785Q810 388 827 372L875 324',
  'M1166 175V277Q1166 307 1199 314L1293 338H1478',
  'M1065 284H1125Q1145 284 1167 271L1261 214M1301 169L1294 338Q1293 377 1322 403L1364 452',
  'M1121 390H1210L1261 434M1404 237V337',
  'M306 572L329 635Q344 652 365 653H550Q585 651 615 674L707 752',
  'M251 751H420Q451 751 463 723L509 607M349 654V769Q347 800 368 820L417 869',
  'M260 817H552Q592 817 620 798L721 731M583 594V650M594 820V882',
  'M-100 706H112Q140 706 166 732L256 807M128 550V702M129 836V997',
  'M820 690L826 798Q827 815 846 831L940 919M704 861H837Q870 861 900 843L958 803H1061',
  'M953 714L960 802Q962 835 988 856L1046 892',
  'M1127 596L1146 651Q1154 682 1149 713L1120 831M1076 767H1223Q1242 767 1266 750L1331 698H1482',
  'M1252 615V698Q1252 721 1269 742L1379 870M1377 602V697',
  'M1166 866V923Q1166 953 1188 974L1278 1045M1546 780Q1509 866 1443 911L1400 939H1311',
  'M255 996L276 1035Q288 1059 328 1059H642M1198 1035H1602'
];
const avenues = [
  'M-250 536H493C623 536 675 510 756 496Q812 485 857 487H988C1089 487 1123 535 1228 535H2050',
  'M622-250V116Q622 178 656 224L675 253Q688 269 688 302V417Q688 465 725 493L755 517Q794 546 794 594V956Q794 991 775 1024L730 1109V1430',
  'M1108-250V123Q1108 163 1079 196L1061 218Q1054 230 1054 255V415Q1054 466 1020 493L995 515Q956 551 950 595L946 652Q944 685 973 704L1054 754Q1071 768 1071 795V1440',
  'M-250 970H453Q523 970 589 949L665 923Q702 913 735 919Q783 933 831 934H1084Q1130 935 1160 945L1215 961Q1244 969 1283 969H2060',
  'M-250 146H406Q456 146 501 128L579 96Q611 84 652 84H1023Q1085 85 1139 112L1232 156Q1270 174 1311 174H1770',
  'M215-250V399Q215 451 233 493L247 527Q258 551 258 596V811Q258 851 224 888L194 925Q173 950 173 986V1410',
  'M1510-250V263Q1510 318 1486 364L1478 385Q1468 402 1468 436V571Q1468 619 1494 659L1521 702Q1530 716 1530 739V1390'
];

const parks = [
  'M282 496Q291 467 331 461L539 452Q594 448 617 477Q625 494 594 503L527 516H335Q285 518 282 496Z',
  'M835 624Q842 596 876 591Q913 588 928 612Q938 631 928 658L918 691Q909 715 872 707L853 699Q823 683 833 653Z',
  'M1532 398Q1557 342 1615 360Q1655 380 1662 451L1668 515L1530 512Z',
  'M1516 556Q1551 550 1643 556Q1659 558 1654 585Q1646 633 1608 676L1571 720Q1559 731 1547 706L1521 657Q1501 620 1516 556Z',
  'M1194 882L1374 884Q1391 886 1384 902L1364 929H1236Q1202 928 1194 902Z',
  'M270 990L496 991Q535 992 552 1027L578 1082H272Q249 1044 270 990Z',
  'M-230 57H111Q148 57 169 87L187 125H-230Z',
  'M1261 115L1330 71Q1370 45 1402 73L1456 132H1297Z'
];
const pathsThroughParks = [
  'M281 500Q340 481 406 490Q488 500 545 488L619 467',
  'M343 456Q364 480 387 488Q406 492 423 515',
  'M831 654Q858 650 878 631Q899 611 927 612M878 631Q875 659 900 671L921 692',
  'M1534 567Q1604 578 1595 624Q1593 639 1577 661L1548 695',
  'M1568 576Q1551 601 1561 628Q1572 650 1591 637M1191 898Q1272 914 1389 896',
  'M529 1030Q436 1010 361 1044Q325 1059 280 1061'
];
const buildings = [
  [289,304,46,29,1],[323,234,63,22,2],[397,227,36,26,0],[444,224,56,32,3],[516,221,63,21,1],[513,293,44,36,4],[602,279,39,28,1],[607,331,36,30,0],
  [314,403,65,26,3],[389,406,51,22,1],[458,404,45,25,0],[565,419,43,17,2],[173,341,27,72,3],[151,158,41,27,4],[132,190,38,54,2],[69,381,64,30,1],
  [710,249,48,31,3],[796,186,69,26,4],[882,178,28,49,2],[966,186,45,26,0],[974,219,46,27,3],[954,263,70,25,1],[722,334,45,24,1],[807,337,41,25,2],
  [808,395,52,24,3],[907,372,60,29,1],[989,369,40,35,4],[682,142,56,28,4],[841,109,55,31,3],
  [1092,247,57,23,0],[1190,229,53,31,2],[1248,246,31,43,1],[1321,231,63,27,4],[1415,269,27,38,3],[1356,355,60,27,1],[1101,329,52,27,3],[1132,403,48,22,2],[1242,395,56,40,4],[1398,404,38,26,1],
  [309,610,72,32,3],[391,611,42,23,0],[456,599,38,29,1],[527,599,44,32,2],[624,619,38,34,0],[289,690,53,36,4],[367,677,45,26,2],
  [483,744,58,45,3],[526,683,49,24,1],[584,730,43,33,4],[643,725,43,29,3],[294,771,32,22,1],[326,831,46,23,2],[430,836,57,25,3],[506,836,52,26,1],[637,814,40,33,2],
  [770,733,34,34,2],[853,735,70,26,3],[907,780,31,26,0],[975,740,49,36,4],[740,806,35,28,0],[853,880,50,23,1],[956,897,59,25,2],
  [1174,612,53,28,3],[1268,619,53,24,1],[1330,622,27,55,2],[1401,631,45,29,4],[1107,671,29,43,0],[1177,698,48,36,1],[1372,720,64,31,3],[1132,787,63,39,4],[1216,785,53,31,2],[1308,803,51,33,3],[1391,780,48,30,1],
  [24,567,71,41,4],[77,634,39,36,1],[161,614,37,73,3],[51,727,57,34,0],[151,756,30,52,2],[199,792,37,41,4],[38,877,75,43,2],
  [277,904,62,26,2],[363,899,77,26,3],[470,904,54,23,0],[548,897,47,29,4],[658,965,51,24,1],
  [1158,113,51,27,1],[1278,184,47,19,0],[1440,116,53,25,1],[1536,276,54,33,3]
];
const trees = [
  [306,477],[330,478],[355,471],[376,475],[397,507],[420,506],[454,479],[478,479],[506,467],[527,463],[550,469],[571,476],
  [854,637],[863,616],[888,611],[905,622],[866,681],[890,687],[913,680],
  [1089,551],[1111,555],[1134,559],[1400,474],[1417,486],[1443,484],[1456,502],
  [1413,568],[1439,568],[1456,581],[1549,395],[1566,407],[1592,385],[1616,397],[1628,423],[1639,455],[1565,472],[1614,481],
  [1544,586],[1566,585],[1614,589],[1630,576],[1624,608],[1605,649],[1573,650],[1541,656],[1570,681],
  [603,869],[626,863],[648,851],[756,972],[790,984],[1237,896],[1270,889],[1301,895],[1340,914],[1365,915],
  [314,1009],[341,1019],[374,1023],[485,1005],[510,1010],[524,1030]
];
const strokes = (paths,className)=>paths.map(d=>`<path class="${className}" d="${d}"/>`).join('');

function buildingShape(w,h,type){
  const a=Math.round(w*.34),b=Math.round(w*.61),m=Math.round(h*.47),d=Math.round(h*.69);
  switch(type){
    case 1: return `M0 3L3 0H${w-4}L${w} 4V${h}H0Z`;
    case 2: return `M0 0H${b}V${m}H${w}V${h}H0Z`;
    case 3: return `M0 0H${w}V${h}H${b}V${d}H${a}V${h}H0Z`;
    case 4: return `M0 0H${w}V${h}H0Z M${a} 6V${h-6}H${b}V6Z`;
    default: return `M0 0H${w}V${h}H0Z`;
  }
}

// Anchor windows to a continuous edge, away from the courtyards and notches.
function buildingLights([x,y,w,h,type],index){
  const vertical=h>w;
  const length=vertical?h:w;
  const count=Math.floor((length-6)/10);
  const edge=type===3||index%3===0&&type!==2?4:h-4;
  const transform=vertical?`translate(${x+4} ${y}) rotate(90)`:`translate(${x} ${y+edge})`;
  let panes='';
  for(let i=0;i<count;i++){
    // Stable lit rooms when the user zooms, pans or changes theme.
    if(i!==index%count&&(index*7+i*3)%5<2)continue;
    const start=(length-count*10)/2+i*10+2;
    panes+=`M${start} 0h6`;
  }
  return `<g transform="${transform}">
    <ellipse cx="${length/2}" rx="${length*.63}" ry="13" fill="url(#window-glow)"/>
    <path d="${panes}" stroke="${['#ffdb94','#ffeac0','#ffbd71'][index%3]}" stroke-width="4"/>
  </g>`;
}

const originIcon=`<span class="origin-dot" aria-hidden="true">
  <svg viewBox="0 0 28 28" fill="currentColor">
    <circle cx="14" cy="8.5" r="5.25"/>
    <path d="M3.5 21.4c0-3.8 4.7-5.9 10.5-5.9s10.5 2.1 10.5 5.9c0 2.2-4.9 3.1-10.5 3.1s-10.5-.9-10.5-3.1Z"/>
  </svg>
</span>`;
const mapNumber=value=>`<b class="map-number">${value}</b>`;

function mapBackground(){
  return `<path class="map-water" d="M1739-400H2460V1510H1740C1629 1317 1597 1116 1648 905C1694 710 1767 639 1736 457C1711 308 1615 219 1639 69Q1670-164 1739-400Z"/>
    <path class="water-edge" d="M1745-80C1598 182 1716 303 1750 474S1708 731 1660 921Q1614 1167 1751 1450"/>
    ${districts.map(d=>`<path class="district district-${d.id}" d="${d.shape}"/>`).join('')}
    ${strokes(parks,'map-park')}
    ${strokes(pathsThroughParks,'park-walk')}
    ${strokes(lanes,'lane-edge')}${strokes(avenues,'avenue-edge')}
    ${strokes(lanes,'lane')}${strokes(avenues,'avenue')}
    <g class="map-buildings" fill-rule="evenodd">${buildings.map(([x,y,w,h,type],i)=>`<path class="roof-${i%3}" transform="translate(${x} ${y})" d="${buildingShape(w,h,type)}"/>`).join('')}</g>
    <g class="building-lights">
      <defs><radialGradient id="window-glow">
        <stop stop-color="#ffbe68" stop-opacity=".46"/>
        <stop offset="1" stop-color="#ffb359" stop-opacity="0"/>
      </radialGradient></defs>
      ${buildings.map(buildingLights).join('')}
    </g>
    <g class="map-trees">${trees.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="${[5,7,4,6][i%4]}"/>`).join('')}</g>
    <g class="map-plaza"><path d="M852 503Q877 496 898 505L907 532L900 558Q878 571 852 559L844 532Z"/><circle cx="876" cy="534" r="21"/></g>`;
}

export function createWelfareMap({element, art, markers, getFrame, icon, escape}) {
  const cameraLayer=art.querySelector('.nav-camera');
  const routes=art.querySelector('#map-routes');
  art.querySelector('#map-background').innerHTML=mapBackground();

  const overview={x:872,y:537,zoom:1};
  const minZoom=.3, maxZoom=4.5;
  let camera={...overview};
  let fixedOverview=false;
  let box, transform, markerPositions=[], layout=new Map();
  let shownPoints=[], comparisonPoints=[], currentPosition=origin;
  let cameraMode='overview', frameSize='';
  let drag, pinch, suppressClickUntil=0;
  const touches=new Map();

  const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
  const mobileZoomThreshold=1.42;
  const overlap=(a,b)=>a.left<b.right+4&&a.right+4>b.left&&a.top<b.bottom+4&&a.bottom+4>b.top;
  const within=(rect,frame)=>rect.left>=frame.x&&rect.top>=frame.y&&rect.right<=frame.x+frame.width&&rect.bottom<=frame.y+frame.height;
  const around=(x,y,half)=>({left:x-half,right:x+half,top:y-half,bottom:y+half});

  function layoutMarkers(frame,hasClusters){
    const detailed=camera.zoom>=(frame.mobile?mobileZoomThreshold:1.35);
    const labels=[], pins=[];
    for(const node of markerPositions){
      const {layer}=node.dataset;
      let x=transform.x+Number(node.dataset.x)*transform.scale;
      let y=transform.y+Number(node.dataset.y)*transform.scale;
      // Reserve the same two rows even when the saved view omits counts.
      const paired=(fixedOverview||hasClusters)&&!detailed&&(layer==='district'||layer==='cluster');
      if((fixedOverview&&paired||layer==='topic')&&cameraMode!=='manual'){
        const pad=Math.min(frame.width/6,frame.mobile?39:55);
        if(frame.width<300){
          const column=Math.round((Number(node.dataset.x)-464)/400);
          x=frame.x+frame.width*(column+.5)/3;
        }else x=clamp(x,frame.x+pad,frame.x+frame.width-pad);
        y=clamp(y,frame.y+26,frame.y+frame.height-28);
      }
      if(paired){
        if(!fixedOverview&&cameraMode!=='manual'&&!shownPoints.length)y=clamp(y,frame.y+26,frame.y+frame.height-28);
        y+=layer==='district'?-14:14;
      }
      node.style.left=`${x}px`;
      node.style.top=`${y}px`;
      const area=around(x,y,layer==='cluster'?13:layer==='checkpoint'?12:9);
      const isDistrict=layer==='district';
      node.hidden=(!isDistrict&&!within(area,frame))||(layer==='cluster'&&detailed)||(layer==='program'&&!detailed);
      if(layer==='topic'){
        const rect={left:x-node.offsetWidth/2,right:x+node.offsetWidth/2,top:y-22,bottom:y+22};
        node.hidden=node.hidden||pins.some(pin=>overlap(pin.area,rect));
        if(!node.hidden)pins.push({node,area:rect});
        continue;
      }
      const label=node.querySelector('.map-label');
      if(label){
        label.classList.remove('is-placed');
        if(!node.hidden)labels.push({node,label,x,y,priority:Number(label.dataset.priority)});
      }
      if(!node.hidden&&!isDistrict&&layer!=='location')pins.push({node,area:layer==='origin'?around(x,y,20):area});
    }
    const occupied=[...pins,...frame.obstacles.map(area=>({area}))];
    const measured=labels.map(entry=>({...entry,width:entry.label.offsetWidth,height:entry.label.offsetHeight}));
    measured.sort((a,b)=>b.priority-a.priority).forEach(({node,label,x,y,width:w,height:h})=>{
      const district=node.dataset.layer==='district';
      const options=district?['center']:['bottom','top','left','right'];
      for(const side of options){
        const offset=district?0:17;
        let left=x-w/2, top=y-h/2;
        if(side==='bottom')top=y+offset;
        if(side==='top')top=y-offset-h;
        if(side==='left')left=x-offset-w;
        if(side==='right')left=x+offset;
        const rect={left,top,right:left+w,bottom:top+h};
        if(!within(rect,frame)||occupied.some(item=>item.node!==node&&overlap(item.area,rect)))continue;
        label.dataset.side=side;
        label.classList.add('is-placed');
        occupied.push({node,area:rect});
        break;
      }
      if(district)node.hidden=!label.classList.contains('is-placed');
    });
  }

  function fitCamera(frame,base,points,focus){
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
    const edge=frame.mobile?23:45;
    const usableWidth=Math.max(1,frame.width-edge*2), usableHeight=Math.max(1,frame.height-edge*2);
    const level=clamp(Math.min(frame.mobile?2.18:1.68,usableWidth/(Math.max(180,maxX-minX)*base),usableHeight/(Math.max(112,maxY-minY)*base)),minZoom,maxZoom);
    const x=(minX+maxX)/2,y=(minY+maxY)/2;
    const roomX=Math.max(0,(usableWidth/(base*level)-(maxX-minX))/2);
    const roomY=Math.max(0,(usableHeight/(base*level)-(maxY-minY))/2);
    return {x:focus?clamp(focus.x,x-roomX,x+roomX):x,y:focus?clamp(focus.y,y-roomY,y+roomY):y,zoom:level};
  }

  function updateSize(){
    box=element.getBoundingClientRect();
    if(!box.width||!box.height)return;
    const frame=getFrame(box);
    const base=Math.min(frame.width/(frame.mobile?1140:1360),frame.height/(frame.mobile?690:910));
    const size=`${frame.width}/${frame.height}`;
    if(frameSize&&size!==frameSize&&cameraMode==='manual'&&shownPoints.length)cameraMode='fit';
    frameSize=size;
    if(cameraMode==='fit'||cameraMode==='current'){
      const points=[...shownPoints,...comparisonPoints];
      if(points.length&&!fixedOverview)camera=fitCamera(frame,base,points,cameraMode==='current'?currentPosition:null);
      else camera={...overview};
    }
    const hasClusters=Boolean(markers.querySelector('.map-cluster'));
    const overviewMap=fixedOverview||hasClusters&&!shownPoints.length&&!comparisonPoints.length;
    const scale=(frame.mobile&&overviewMap?Math.min(frame.width/1160,Math.max(.214,(frame.height-58)/540)):base)*camera.zoom;
    const cx=frame.x+frame.width/2,cy=frame.y+frame.height/2;
    transform={scale,x:cx-camera.x*scale,y:cy-camera.y*scale};
    cameraLayer.setAttribute('transform',`translate(${transform.x.toFixed(2)} ${transform.y.toFixed(2)}) scale(${scale.toFixed(5)})`);
    markers.classList.toggle('compact-labels',scale<.24||(scale<.27&&!frame.mobile));
    layoutMarkers(frame,hasClusters);
  }

  function locatePrograms(programs){
    layout=new Map();
    for(const district of districts){
      const entries=programs.filter(p=>p.category===district.id).sort((a,b)=>a.id.localeCompare(b.id));
      const columns=district.id==='learning'?4:3;
      entries.forEach((p,i)=>{
        const row=Math.floor(i/columns),col=i%columns;
        const [x,y]=district.grid;
        layout.set(p.id,{x:x+(columns===4?75:91)*col+17*(row%2),y:y+58*row-(col%2)*9});
      });
    }
    const other=programs.filter(p=>!layout.has(p.id)).sort((a,b)=>a.id.localeCompare(b.id));
    other.forEach((p,i)=>layout.set(p.id,{x:390+(i%10)*84,y:1015+Math.floor(i/10)*52}));
  }

  function geometry(program){
    const goal=layout.get(program.id);
    if(!goal||!program.steps.length)return [];
    const dx=goal.x-origin.x,dy=goal.y-origin.y,n=program.steps.length;
    const perpendicular={x:-dy,y:dx};
    const direction=program.category==='activity'||program.category==='learning'?-1:1;
    const span=Math.hypot(dx,dy);
    const spacing=Math.max(1,Math.min(1.55,355/span));
    const start={x:origin.x-dx*(spacing-1)*.19,y:origin.y-dy*(spacing-1)*.19};
    return [origin,...program.steps.map((_,i)=>{
      const t=(i+1)/(n+1);
      const curve=Math.sin(t*Math.PI)*direction*(.19+(spacing-1)*.58);
      return {x:start.x+(goal.x-start.x)*t+perpendicular.x*curve,y:start.y+(goal.y-start.y)*t+perpendicular.y*curve};
    }),goal];
  }

  function segments(program,isSelected,completed,active){
    const points=geometry(program);
    return points.slice(1).map((b,i)=>{
      const a=points[i],dx=b.x-a.x,dy=b.y-a.y;
      const bend=Math.abs(dx)>Math.abs(dy);
      const controls=bend?`${a.x+dx*.55} ${a.y} ${b.x-dx*.45} ${b.y}`:`${a.x} ${a.y+dy*.55} ${b.x} ${b.y-dy*.45}`;
      const isDestination=i===program.steps.length;
      const done=isDestination?completed.length===i:completed.includes(i);
      const state=done?'travelled':active===i?'upcoming':'pending';
      const d=`M${a.x} ${a.y}C${controls} ${b.x} ${b.y}`;
      return `${isSelected?`<path class="road-route route-halo" d="${d}"/>`:''}<path data-program="${escape(program.id)}" ${isDestination?'data-arrival=""':`data-step="${i}"`} class="road-route ${isSelected?`primary-route ${state}`:'alternative-route'}" d="${d}"/>`;
    }).join('');
  }

  // Composite journeys: one leg per program, from the origin through each program's district location.
  const bezier=(a,b,t)=>{
    const dx=b.x-a.x,dy=b.y-a.y,bend=Math.abs(dx)>Math.abs(dy);
    const c1=bend?{x:a.x+dx*.55,y:a.y}:{x:a.x,y:a.y+dy*.55};
    const c2=bend?{x:b.x-dx*.45,y:b.y}:{x:b.x,y:b.y-dy*.45};
    const u=1-t;
    return {x:u*u*u*a.x+3*u*u*t*c1.x+3*u*t*t*c2.x+t*t*t*b.x,y:u*u*u*a.y+3*u*u*t*c1.y+3*u*t*t*c2.y+t*t*t*b.y,d:`M${a.x} ${a.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`};
  };
  function journeyLegs(stops){
    const legs=[];
    let from=origin;
    for(const stop of stops){
      const to=layout.get(stop.program.id);
      if(!to)continue;
      const n=stop.program.steps.length;
      const checkpoints=stop.program.steps.map((_,i)=>bezier(from,to,(i+1)/(n+1)));
      legs.push({stop,from,to,d:bezier(from,to,0).d,checkpoints});
      from=to;
    }
    return legs;
  }

  function renderJourney({journey,categories,category}){
    const legs=journeyLegs(journey.stops);
    const alternatives=(journey.alternatives||[]).map(stops=>journeyLegs(stops));
    shownPoints=[origin,...legs.flatMap(leg=>[...leg.checkpoints,leg.to])];
    comparisonPoints=alternatives.flat().map(leg=>leg.to);
    const done=legs.filter(leg=>leg.stop.done);
    currentPosition=done.length?done.at(-1).to:origin;
    routes.innerHTML=alternatives.flat().map(leg=>`<path class="road-route alternative-route journey-alternative" d="${leg.d}"/>`).join('')
      +legs.map(leg=>{
        const state=leg.stop.done?'travelled':leg.stop.current?'upcoming':'pending';
        return `<path class="road-route route-halo" d="${leg.d}"/><path class="road-route primary-route journey-leg ${state}" data-program="${escape(leg.stop.program.id)}" d="${leg.d}"/>`;
      }).join('');
    const districtMarkers=districts.map(d=>{
      const c=categories.find(c=>c.id===d.id);
      if(!c)return '';
      return `<span class="map-marker district-label ${d.id} ${category!=='all'&&category!==d.id?'is-muted':''}" ${position(d,'district')}><span class="map-label" data-priority="2">${icon(c.icon)}${escape(c.name)}</span></span>`;
    }).join('');
    const departure=`<span class="map-marker map-origin" ${position(origin,'origin')}>${originIcon}${label('출발지',3)}</span>`;
    const steps=legs.flatMap(leg=>leg.checkpoints.map((point,i)=>{
      const passed=leg.stop.completed.includes(i);
      return `<span class="map-marker journey-step ${passed?'passed':''} ${leg.stop.current&&leg.stop.next===i?'target':''}" ${position(point,'location')} aria-hidden="true"></span>`;
    })).join('');
    const last=legs.length-1;
    const stopMarkers=legs.map((leg,index)=>{
      const {stop}=leg, final=index===last;
      const role=stop.done?'경로 완료':stop.current?'다음 행동':final?'최종 목표':'경유 제도';
      const text=stop.current?`다음 · ${stop.program.title}`:final?`목표 · ${stop.program.title}`:stop.program.title;
      const pin=stop.done?icon('check'):final&&!stop.current?icon('flag'):mapNumber(index+1);
      return `<button class="map-marker nav-waypoint journey-stop ${stop.done?'passed':''} ${stop.current?'target':''} ${final?'journey-goal':''}" ${position(leg.to,'checkpoint')} data-action="journey-stop" data-id="${escape(stop.program.id)}" aria-label="${index+1}번째 제도 ${escape(stop.program.title)} · ${role}" ${stop.current?'aria-current="step"':''}><span class="waypoint-pin">${pin}</span>${label(text,stop.current?6:final?5:3)}</button>`;
    }).join('');
    markers.innerHTML=districtMarkers+departure+steps+stopMarkers
      +(legs.length?`<span class="map-marker nav-location journey-location" ${position(currentPosition,'location')} data-position="${done.length}" aria-hidden="true"></span>`:'');
    markerPositions=[...markers.children];
    updateSize();
  }

  const position=({x,y},layer)=>`data-x="${x}" data-y="${y}" data-layer="${layer}"`;
  const label=(text,priority)=>`<span class="map-label" aria-hidden="true" data-priority="${priority}">${escape(text)}</span>`;

  function renderTopics(groups,active){
    fixedOverview=true;
    shownPoints=[];
    comparisonPoints=[];
    currentPosition=origin;
    routes.replaceChildren();
    markers.innerHTML=districts.map(d=>{
      const group=groups.find(item=>item.id===d.id);
      if(!group)return '';
      const count=group.items.length.toLocaleString('ko-KR');
      return `<button class="map-marker map-cluster topic-pin ${d.id}" ${position(d,'topic')}
        data-action="directory-topic" data-topic="${d.id}" aria-pressed="${active===d.id}"
        aria-label="${escape(group.name)} 기관 자료 ${count}건">
        <strong>${icon(group.icon||d.icon)}${escape(group.name)}</strong><span>${mapNumber(count)}</span></button>`;
    }).join('');
    markers.insertAdjacentHTML('beforeend',`<button class="map-marker map-origin" ${position(origin,'origin')} data-action="profile" aria-label="내 위치 설정">${originIcon}</button>`);
    markerPositions=[...markers.children];
    showOverview();
  }

  function render({programs,categories,visible,studentOverview,alternatives,selected,category,profile,completed,next,guiding,comparing,savedMap,focusedRoute,journey,steady=false}){
    fixedOverview=steady;
    locatePrograms(programs);
    if(journey){
      renderJourney({journey,categories,category});
      return;
    }
    const destination=selected&&layout.get(selected.id);
    const finished=Boolean(selected?.steps.length&&next<0);
    shownPoints=selected?geometry(selected):[];
    comparisonPoints=comparing?[origin,...visible.slice(0,6).map(p=>layout.get(p.id)).filter(Boolean)]:[];
    currentPosition=(finished&&shownPoints.at(-1))||(guiding&&shownPoints[next+1])||origin;
    routes.innerHTML=alternatives.filter(p=>p.id!==selected?.id&&p.steps.length).map(p=>segments(p,false,[],null)).join('')
      +(selected&&shownPoints.length?segments(selected,true,completed,guiding?next:null):'');

    const districtMarkers=districts.map(d=>{
      const c=categories.find(c=>c.id===d.id)??d;
      const empty=!programs.some(p=>p.category===d.id);
      const muted=category!=='all'&&category!==d.id;
      const className=`map-marker district-label ${d.id} ${muted?'is-muted':''}`;
      const text=`<span class="map-label" data-priority="${comparing||focusedRoute||savedMap?2:4}">${icon(c.icon)}${escape(c.name)}</span>`;
      return empty||focusedRoute||comparing
        ?`<span class="${className}" ${position(d,'district')}>${text}</span>`
        :`<button class="${className}" ${position(d,'district')} data-action="category" data-category="${d.id}" aria-label="${escape(c.name)} 분야" aria-pressed="${category===d.id}">${text}</button>`;
    }).join('');
    const clusters=comparing||focusedRoute||savedMap?'':districts.map(d=>{
      const entries=visible.filter(p=>p.category===d.id);
      const name=categories.find(c=>c.id===d.id)?.name??d.name;
      if(!entries.length){
        const closed=studentOverview&&programs.filter(p=>p.category===d.id).length;
        if(closed){
          return `<button class="map-marker map-cluster ${d.id} is-closed" ${position(d,'cluster')} data-action="map-cluster" data-category="${d.id}" aria-label="${escape(name)} 제도 ${closed}개 모두 마감, 안내 보기"><span>마감</span></button>`;
        }
        return `<span class="map-marker map-cluster ${d.id} is-empty" ${position(d,'cluster')} role="img" aria-label="${escape(name)} 제도 0개"><span>${mapNumber(0)}</span></span>`;
      }
      return `<button class="map-marker map-cluster ${d.id}" ${position(d,'cluster')} data-action="map-cluster" data-category="${d.id}" aria-label="${escape(name)} 제도 ${entries.length}개 보기"><span>${mapNumber(entries.length)}</span></button>`;
    }).join('');
    const destinations=visible.map((p,index)=>{
      const point=layout.get(p.id);
      if(!point||p.id===selected?.id)return '';
      return `<button class="map-marker map-destination ${escape(districts.some(d=>d.id===p.category)?p.category:'')}" ${position(point,comparing?'candidate':savedMap?'saved':'program')} data-action="${comparing?'compare-route':'map-destination'}" data-id="${escape(p.id)}" aria-label="${escape(p.title)} ${comparing?'지도에서 선택':'경로 보기'}" ${comparing?'aria-pressed="false"':''}><span class="destination-dot">${comparing?mapNumber(index+1):icon(savedMap?'bookmark':'pin')}</span>${(!comparing||index<4)?label(p.title,savedMap?4:1):''}</button>`;
    }).join('');
    const departure=`<${focusedRoute?'span':'button'} class="map-marker map-origin" ${position(origin,'origin')} ${focusedRoute?'':`data-action="profile" aria-label="출발지 ${escape(profile)} 설정"`}>${originIcon}${focusedRoute?label('출발지',3):''}</${focusedRoute?'span':'button'}>`;
    const stops=selected&&shownPoints.length?selected.steps.map((step,i)=>{
      const done=completed.includes(i),current=guiding&&next===i;
      if(comparing)return `<span class="map-marker comparison-stop" ${position(shownPoints[i+1],'location')} aria-hidden="true"></span>`;
      return `<button class="map-marker nav-waypoint ${done?'passed':''} ${current?'target':''}" ${position(shownPoints[i+1],'checkpoint')} data-action="expand-step" data-id="${escape(selected.id)}" data-step="${i}" aria-label="${i+1}단계 ${escape(step.title)}${done?' 확인 완료':current?' 현재 단계':''}" ${current?'aria-current="step"':''}><span class="waypoint-pin">${done?icon('check'):mapNumber(i+1)}</span>${current?label('현재 단계',6):''}</button>`;
    }).join(''):'';
    const selectedIndex=visible.findIndex(p=>p.id===selected?.id);
    const goal=destination?`<button class="map-marker map-destination chosen-destination" ${position(destination,'goal')} data-action="${comparing?'compare-route':'map-destination'}" data-id="${escape(selected.id)}" aria-label="${escape(selected.title)} ${finished?'단계 확인 완료':'목적지'}" ${finished?'aria-current="location"':comparing?'aria-pressed="true"':''}><span class="destination-dot">${comparing&&selectedIndex>=0?mapNumber(selectedIndex+1):icon(finished?'check':'flag')}</span>${label(guiding?'목적지':selected.title,5)}</button>`:'';
    markers.innerHTML=districtMarkers+clusters+destinations+departure+stops+goal
      +((guiding||finished)&&shownPoints.length?`<span class="map-marker nav-location" ${position(currentPosition,'location')} data-position="${finished?selected.steps.length:next}" aria-hidden="true"></span>`:'');
    markerPositions=[...markers.children];
    updateSize();
  }

  function move(x,y,zoom=camera.zoom){
    cameraMode='manual';
    camera={x:clamp(x,145,1610),y:clamp(y,110,1020),zoom:clamp(zoom,minZoom,maxZoom)};
    updateSize();
  }

  function zoom(by,point){
    const next=clamp(camera.zoom*by,minZoom,maxZoom);
    if(!point||!transform){
      move(camera.x,camera.y,next);
      return;
    }
    const factor=(1-camera.zoom/next)/transform.scale;
    const frame=getFrame(box);
    move(camera.x+(point.x-box.left-frame.x-frame.width/2)*factor,camera.y+(point.y-box.top-frame.y-frame.height/2)*factor,next);
  }

  function showOverview(){
    cameraMode='overview';
    camera={...overview};
    updateSize();
  }

  function fit(){
    cameraMode='fit';
    updateSize();
  }

  const metrics=()=>{
    const [a,b]=[...touches.values()];
    return b&&{x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.hypot(a.x-b.x,a.y-b.y)};
  };
  element.addEventListener('pointerdown',event=>{
    if(event.button!==0||!transform)return;
    if(!touches.size)suppressClickUntil=0;
    if(event.pointerType==='touch'){
      touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
      if(touches.size===2){
        for(const id of touches.keys())element.setPointerCapture?.(id);
        pinch=metrics();
        drag=null;
        return;
      }
    }
    if(event.isPrimary)drag={id:event.pointerId,x:event.clientX,y:event.clientY,camera,moved:false};
  });
  element.addEventListener('pointermove',event=>{
    if(touches.has(event.pointerId))touches.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pinch){
      const next=metrics();
      if(next&&pinch.distance>1){
        zoom(next.distance/pinch.distance,next);
        move(camera.x-(next.x-pinch.x)/transform.scale,camera.y-(next.y-pinch.y)/transform.scale);
        pinch=next;
      }
      return;
    }
    if(!drag||drag.id!==event.pointerId)return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<6)return;
    if(!drag.moved)element.setPointerCapture?.(event.pointerId);
    drag.moved=true;
    element.classList.add('is-panning');
    move(drag.camera.x-dx/transform.scale,drag.camera.y-dy/transform.scale);
  });
  const finishDrag=event=>{
    touches.delete(event.pointerId);
    if(pinch){
      if(touches.size<2)pinch=null;
      suppressClickUntil=performance.now()+160;
    }
    if(!drag||drag.id!==event.pointerId)return;
    if(drag.moved)suppressClickUntil=performance.now()+160;
    drag=null;
    element.classList.remove('is-panning');
  };
  for(const type of ['pointerup','pointercancel','lostpointercapture'])element.addEventListener(type,finishDrag);
  element.addEventListener('click',event=>{
    if(performance.now()>=suppressClickUntil||!event.detail)return;
    event.preventDefault();
    event.stopPropagation();
  },true);
  element.addEventListener('wheel',event=>{
    event.preventDefault();
    zoom(event.deltaY<0?1.15:1/1.15,{x:event.clientX,y:event.clientY});
  },{passive:false});

  return {
    render,renderTopics,updateSize,fit,showOverview,zoom,
    recenter(){
      if(shownPoints.length){
        cameraMode='current';
        updateSize();
      }else move(origin.x,origin.y,Math.max(camera.zoom,1.15));
    },
    focusCategory(id){
      const district=districts.find(d=>d.id===id);
      if(district)move(district.x,district.y,2.35);
      else showOverview();
    }
  };
}
