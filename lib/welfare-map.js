// Both kinds of guidance use a diagram of application steps, never agency addresses.
// Search results use topic counts until the user starts a specific route.
const origin = {x:876,y:534};
const standardDistricts = [
  {id:'aid', name:'장학·학자금', icon:'wallet', x:464,y:326, grid:[350,361], shape:'M282 254Q285 225 318 220L543 207Q578 205 603 223L662 280V411Q662 441 632 445H314Q279 444 274 408L265 316Q265 293 282 254Z'},
  {id:'wellness', name:'마음·건강', icon:'heart', x:874,y:294, grid:[771,286], shape:'M706 225Q709 172 754 170L981 164Q1028 165 1038 208L1045 365Q1041 414 1002 420L755 423Q705 418 702 380Z'},
  {id:'learning', name:'진로·일경험', icon:'book', x:1267,y:329, grid:[1137,355], shape:'M1094 229Q1116 202 1160 204L1356 211Q1406 213 1439 257L1460 291L1452 401Q1449 446 1404 455L1164 436Q1119 430 1095 396L1073 352V267Z'},
  {id:'activity', name:'활동·공모전', icon:'sparkles', x:484,y:730, grid:[366,721], shape:'M281 649Q288 615 323 609L588 584Q625 583 657 603L690 629L709 805Q711 843 674 859L629 877L332 866Q299 863 281 832L259 781Z'},
  {id:'academic', name:'학사·학적', icon:'cap', x:888,y:822, grid:[778,827], shape:'M758 756Q772 716 811 714H991Q1034 714 1045 758L1052 856Q1055 915 1003 931L792 924Q754 918 738 875L723 837Z'},
  {id:'campus', name:'캠퍼스 생활', icon:'building', x:1267,y:730, grid:[1148,718], shape:'M1132 615Q1151 594 1182 590L1394 598Q1439 598 1456 638L1466 772Q1465 797 1444 819L1412 854Q1390 871 1360 869L1132 861Q1102 860 1084 831L1068 792L1084 670Z'}
];

// The guide's two northern areas meet along the street into the central plaza.
// Keep the road graph intact so saved routes still follow the same streets.
const guideDistricts = [
  {...standardDistricts.find(d=>d.id==='aid'),x:548,y:311,
    shape:'M282 254Q285 225 318 220L704 171Q750 166 755 211L760 238Q764 267 790 284L861 339V394Q861 424 825 427L314 445Q279 444 274 408L265 316Q265 293 282 254Z'},
  {...standardDistricts.find(d=>d.id==='learning'),x:1180,y:311,
    shape:'M797 205Q790 163 837 164L1082 176L1356 211Q1406 213 1439 257L1460 291L1452 401Q1449 446 1404 455L935 422Q900 419 900 389V322L811 257Q799 248 797 205Z'},
  {...standardDistricts.find(d=>d.id==='activity'),y:761},
  {...standardDistricts.find(d=>d.id==='academic'),y:761,
    shape:'M722 692Q720 650 768 642L976 643Q1028 645 1040 690L1052 856Q1055 915 1003 931L792 924Q754 918 738 875L723 837Z'},
  {...standardDistricts.find(d=>d.id==='campus'),y:761}
];

const northStreet='M764 106L777 229Q781 254 800 270L881 329V426';
const lanes = [
  'M-200 294H107Q165 294 185 259L219 190', 'M115 132V241Q115 278 85 306L36 353V520',
  'M297 184L313 256Q321 272 350 272H524Q564 272 587 297L673 382',
  'M305 270L296 344Q295 373 321 382H534Q587 385 627 420L682 464',
  'M493 211L470 262Q458 288 459 312V384M559 257V365Q559 394 545 414L504 448',
  northStreet,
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
const westApproach='M622-250V116Q622 178 656 224L675 253Q688 269 688 302V417Q688 465 725 493';
const eastApproach='M1108-250V123Q1108 163 1079 196L1061 218Q1054 230 1054 255V415Q1054 466 1020 493';
const westExit='L755 517Q794 546 794 594V956Q794 991 775 1024L730 1109V1430';
const eastExit='L995 515Q956 551 950 595L946 652Q944 685 973 704L1054 754Q1071 768 1071 795V1440';
const avenues = [
  'M-250 536H493C623 536 675 510 756 496Q812 485 857 487H988C1089 487 1123 535 1228 535H2050',
  westApproach+westExit,
  eastApproach+eastExit,
  'M-250 970H453Q523 970 589 949L665 923Q702 913 735 919Q783 933 831 934H1084Q1130 935 1160 945L1215 961Q1244 969 1283 969H2060',
  'M-250 146H406Q456 146 501 128L579 96Q611 84 652 84H1023Q1085 85 1139 112L1232 156Q1270 174 1311 174H1770',
  'M215-250V399Q215 451 233 493L247 527Q258 551 258 596V811Q258 851 224 888L194 925Q173 950 173 986V1410',
  'M1510-250V263Q1510 318 1486 364L1478 385Q1468 402 1468 436V571Q1468 619 1494 659L1521 702Q1530 716 1530 739V1390'
];

// Routing uses intersections on the illustrated map, not real-world coordinates.
// The short connecting streets are drawn from the same points used for navigation.
const connectors=[
  [[776,534],[876,534],[966,534]],
  [[876,534],[794,594]], [[876,534],[950,584]],
  [[876,534],[876,487],[881,426]],
  [[688,382],[670,382]],
  [[1054,390],[1121,390]],
  [[794,690],[820,690]],
  [[794,860],[704,860]],
  [[1060,767],[1140,767]],
  [[688,417],[627,420]],
  [[733,500],[662,541],[608,590],[583,650]],
  [[1020,493],[1090,543],[1127,596]]
];
const roadLines=[
  // Central avenues and the four approaches to the plaza.
  [[688,318],[688,382],[688,417],[688,463],[733,500],[776,534],[794,570],[794,594],[794,690],[794,860],[794,925]],
  [[733,500],[802,487],[876,487],[984,487],[1020,493]],
  [[1054,284],[1054,314],[1054,390],[1054,452],[1020,493],[966,534],[950,584],[944,681],[973,704],[1054,754],[1060,767],[1071,803],[1071,934]],
  [[794,925],[831,934],[1071,934]],
  // Local streets in each of the six districts.
  [[321,382],[350,382],[459,382],[534,382],[554,388],[627,420]],
  [[350,272],[468,272],[524,272],[559,278],[587,297],[670,382]],
  [[468,272],[459,312],[459,382]], [[559,278],[559,365],[554,388]],
  [[688,318],[782,318],[866,318],[955,318],[1054,314]],
  [[688,382],[785,388],[827,372],[881,329],[881,426]],
  [[777,229],[800,270],[866,318],[881,329]], [[933,206],[933,286],[955,318],[1007,377]],
  [[1054,284],[1125,284],[1166,271],[1261,214]],
  [[1166,271],[1166,305],[1294,338],[1404,338]], [[1298,235],[1294,338],[1322,403]],
  [[1121,390],[1210,390],[1261,434]],
  [[349,653],[491,653],[550,653],[583,650],[615,674],[707,752]],
  [[349,653],[349,751],[365,817],[552,817],[620,798],[707,752]],
  [[349,751],[451,751],[491,653]],
  [[820,690],[824,773],[827,815],[871,854],[940,919]],
  [[794,860],[835,860],[871,854],[900,843],[960,803],[1071,803]],
  [[953,714],[960,803],[988,856],[1046,892]],
  [[1127,596],[1154,679],[1149,713],[1140,767],[1120,831]],
  [[1140,767],[1223,767],[1269,742],[1331,698],[1377,698],[1460,698]],
  [[1252,615],[1252,718],[1269,742],[1340,826]], [[1377,620],[1377,698]],
  ...connectors
];
const stopsByArea={
  aid:[[350,382],[524,272],[627,420],[350,272],[459,382],[587,297]],
  wellness:[[777,229],[955,318],[785,388],[933,206],[1007,377],[866,318]],
  learning:[[1210,390],[1166,271],[1404,338],[1261,214],[1322,403],[1125,284]],
  activity:[[349,653],[552,817],[615,674],[365,817],[491,653],[451,751]],
  academic:[[794,860],[1071,803],[820,690],[940,919],[953,714],[871,854],[988,856],[824,773],[1046,892],[960,803]],
  campus:[[1140,767],[1331,698],[1252,615],[1340,826],[1460,698],[1154,679]]
};
const distance=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
const between=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const xy=([x,y])=>({x,y});
const junctions=new Map();
for(const line of roadLines){
  let prev;
  for(const pair of line){
    const key=pair.join(',');
    if(!junctions.has(key))junctions.set(key,{...xy(pair),edges:new Map()});
    const point=junctions.get(key);
    if(prev){
      const length=distance(prev,point);
      prev.edges.set(point,length);
      point.edges.set(prev,length);
    }
    prev=point;
  }
}
function junction(point){
  const exact=junctions.get(point.x+','+point.y);
  if(exact)return exact;
  // Additional catalog entries use a short spur to their nearest junction.
  let closest;
  for(const node of junctions.values()){
    if(!closest||distance(point,node)<distance(point,closest))closest=node;
  }
  return closest;
}

// Dijkstra, cached per starting junction. Each ordered journey leg is routed
// independently so the application's required sequence can never be reordered.
const treesByStart=new Map();
function shortestRoad(start,end){
  const source=junction(start), target=junction(end);
  if(!treesByStart.has(source)){
    const costs=new Map([[source,0]]), previous=new Map(), pending=new Set([source]);
    while(pending.size){
      let best;
      for(const node of pending)if(!best||costs.get(node)<costs.get(best))best=node;
      pending.delete(best);
      for(const [neighbor,length] of best.edges){
        const cost=costs.get(best)+length;
        if(cost>=(costs.get(neighbor)??Infinity))continue;
        costs.set(neighbor,cost);
        previous.set(neighbor,best);
        pending.add(neighbor);
      }
    }
    treesByStart.set(source,previous);
  }
  const previous=treesByStart.get(source);
  const points=[];
  for(let node=target;node;node=previous.get(node))points.push({x:node.x,y:node.y});
  points.reverse();
  if(distance(start,source))points.unshift(start);
  if(distance(end,target))points.push(end);
  return points;
}

// Trim each corner to at most half of either adjacent street. Sampling the
// quadratic once keeps the stroke, hit area and step markers on the same line.
function roundedRoad(points){
  const samples=[points[0]];
  for(let i=1;i<points.length-1;i++){
    const prev=points[i-1],p=points[i],next=points[i+1];
    const a=distance(prev,p),b=distance(p,next);
    const radius=Math.min(42,a*.48,b*.48);
    const left=between(p,prev,radius/a),right=between(p,next,radius/b);
    samples.push(left);
    for(let j=1;j<=12;j++){
      const t=j/12;
      samples.push(between(between(left,p,t),between(p,right,t),t));
    }
  }
  samples.push(points.at(-1));
  return samples;
}
const pathData=points=>'M'+points.map(p=>p.x.toFixed(2)+' '+p.y.toFixed(2)).join('L');
export function diagramRoute(start,end,steps){
  const road=shortestRoad(start,end);
  const points=roundedRoad(road);
  const length=points.reduce((sum,p,i)=>i?sum+distance(points[i-1],p):0,0);
  const sections=[],checkpoints=[];
  let traversed=0,section=[start];
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],span=distance(a,b);
    while(span&&checkpoints.length<steps){
      const at=length*(checkpoints.length+1)/(steps+1);
      if(at>traversed+span)break;
      const stop=between(a,b,(at-traversed)/span);
      checkpoints.push(stop);
      section.push(stop);
      sections.push(pathData(section));
      section=[stop];
    }
    section.push(b);
    traversed+=span;
  }
  sections.push(pathData(section));
  return {road,checkpoints,sections};
}

// The guide's enlarged education district occupies the central park.
const centralPark={
  park:'M835 624Q842 596 876 591Q913 588 928 612Q938 631 928 658L918 691Q909 715 872 707L853 699Q823 683 833 653Z',
  walk:'M831 654Q858 650 878 631Q899 611 927 612M878 631Q875 659 900 671L921 692',
  trees:[[854,637],[863,616],[888,611],[905,622],[866,681],[890,687],[913,680]]
};
const parks = [
  'M282 496Q291 467 331 461L539 452Q594 448 617 477Q625 494 594 503L527 516H335Q285 518 282 496Z',
  centralPark.park,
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
  centralPark.walk,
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
  ...centralPark.trees,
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
// Narrow no-break spaces keep Korean category pairs together without changing search data.
export const categoryLabel=name=>name?.replace(/(?<=\S)·(?=\S)/g,'\u202f·\u202f');
const mapNumber=value=>`<b class="map-number">${value}</b>`;

function mapBackground(districts,guide){
  const mainRoads=guide?[
    ...avenues.filter(path=>!path.startsWith(westApproach)&&!path.startsWith(eastApproach)),
    'M725 493'+westExit,'M1020 493'+eastExit,'M764-250V106',northStreet+'L876 487'
  ]:avenues;
  const localRoads=guide?[...lanes.filter(path=>path!==northStreet),westApproach,eastApproach]:lanes;
  const streets=localRoads.concat(connectors.map(line=>pathData(roundedRoad(line.map(xy)))));
  return `<path class="map-water" d="M1739-400H2460V1510H1740C1629 1317 1597 1116 1648 905C1694 710 1767 639 1736 457C1711 308 1615 219 1639 69Q1670-164 1739-400Z"/>
    <path class="water-edge" d="M1745-80C1598 182 1716 303 1750 474S1708 731 1660 921Q1614 1167 1751 1450"/>
    <defs><filter id="district-blur" x="-30%" y="-35%" width="160%" height="170%">
      <feGaussianBlur stdDeviation="8"/>
    </filter></defs>
    <path id="district-glow" filter="url(#district-blur)"/>
    ${districts.map(d=>`<path class="district district-${d.id} ${d.id}" data-district="${d.id}" d="${d.shape}"/>`).join('')}
    ${strokes(guide?parks.filter(d=>d!==centralPark.park):parks,'map-park')}
    ${strokes(guide?pathsThroughParks.filter(d=>d!==centralPark.walk):pathsThroughParks,'park-walk')}
    ${strokes(streets,'lane-edge')}${strokes(mainRoads,'avenue-edge')}
    ${strokes(streets,'lane')}${strokes(mainRoads,'avenue')}
    <g class="map-buildings" fill-rule="evenodd">${buildings.map(([x,y,w,h,type],i)=>`<path class="roof-${i%3}" transform="translate(${x} ${y})" d="${buildingShape(w,h,type)}"/>`).join('')}</g>
    <g class="building-lights">
      <defs><radialGradient id="window-glow">
        <stop stop-color="#ffbe68" stop-opacity=".46"/>
        <stop offset="1" stop-color="#ffb359" stop-opacity="0"/>
      </radialGradient></defs>
      ${buildings.map(buildingLights).join('')}
    </g>
    <g class="map-trees">${trees.map((tree,i)=>guide&&centralPark.trees.includes(tree)?'':`<circle cx="${tree[0]}" cy="${tree[1]}" r="${[5,7,4,6][i%4]}"/>`).join('')}</g>
    ${guide?districts.map(d=>`<path class="guide-outline ${d.id}" data-outline="${d.id}" d="${d.shape}"/>`).join(''):''}
    <g class="map-plaza"><path d="M852 503Q877 496 898 505L907 532L900 558Q878 571 852 559L844 532Z"/><circle cx="876" cy="534" r="21"/></g>`;
}

export function createWelfareMap({element, art, markers, getFrame, icon, escape, guideLayout=false}) {
  const districts=guideLayout?guideDistricts:standardDistricts;
  const cameraLayer=art.querySelector('.nav-camera');
  const routes=art.querySelector('#map-routes');
  art.querySelector('#map-background').innerHTML=mapBackground(districts,guideLayout);

  const areas=art.querySelectorAll('[data-district],[data-outline]');
  const glow=art.querySelector('#district-glow');
  function highlightDistrict(id){
    for(const area of areas)area.classList.toggle('is-selected',(area.dataset.district??area.dataset.outline)===id);
    const current=districts.find(d=>d.id===id);
    glow.setAttribute('class',current?.id??'');
    glow.setAttribute('d',current?.shape??'');
  }

  const overview={x:872,y:537,zoom:1};
  const minZoom=.3, maxZoom=4.5;
  let camera={...overview};
  let fixedOverview=false;
  let box, transform, markerPositions=[], layout=new Map();
  // Font fallback and user letter spacing can resize a label without resizing the map.
  // Observe its unscaled box. The scale transform itself does not trigger another resize.
  const titleObserver=guideLayout && typeof ResizeObserver!=='undefined'
    ? new ResizeObserver(()=>updateSize()) : null;
  function collectMarkers(){
    markerPositions=[...markers.children];
    titleObserver?.disconnect();
    if(titleObserver){
      for(const title of markers.querySelectorAll('[data-layer="topic"] strong')){
        titleObserver.observe(title);
      }
    }
  }

  let shownPoints=[], comparisonPoints=[], currentPosition=origin;
  let cameraMode='overview', frameSize='';
  let drag, pinch, suppressClickUntil=0;
  const touches=new Map();

  const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
  const mobileZoomThreshold=1.42;
  const overlap=(a,b)=>a.left<b.right+4&&a.right+4>b.left&&a.top<b.bottom+4&&a.bottom+4>b.top;
  const within=(rect,frame)=>rect.left>=frame.x&&rect.top>=frame.y&&rect.right<=frame.x+frame.width&&rect.bottom<=frame.y+frame.height;
  const around=(x,y,half)=>({left:x-half,right:x+half,top:y-half,bottom:y+half});

  function guideColumn(node,frame){
    const x=Number(node.dataset.x);
    const north=Number(node.dataset.y)<origin.y;
    const column=north?(x<origin.x?0:1):Math.round((x-464)/400);
    return frame.x+frame.width*(north?(column+.5)/2:.5+(column-1)*.35);
  }

  // The overview keeps the field names fixed. Run the steps through the open
  // street between rows and end in the space normally used for the count.
  function overviewRoute(frame,fields){
    const goal=markers.querySelector('.chosen-destination');
    if(!goal)return;
    const field=fields.find(({node})=>node.classList.contains(goal.dataset.guideTopic));
    if(!field)return;
    const count=markers.querySelectorAll('.nav-waypoint').length;
    const north=Number(field.node.dataset.y)<origin.y;
    if(north&&count<=2)return;
    const x=(field.area.left+field.area.right)/2;
    const y=field.area.bottom+(frame.mobile?17:20);
    const mid=frame.x+frame.width/2;
    const direction=x<mid?-1:1;
    const top=Math.max(...fields.slice(0,2).map(f=>f.area.bottom));
    const bottom=Math.min(...fields.slice(2).map(f=>f.area.top));
    const street=(top+bottom)/2;
    const bend=field.node.classList.contains('academic')?field.area.right+8:
      x-direction*((field.area.right-field.area.left)/2+8);
    const length=Math.max(count*43,Math.abs((north?x:bend)-mid));
    const start=mid-direction*Math.max(0,length-frame.width/2+30);
    const points=[{x:start,y:frame.y+frame.height/2}];
    for(let i=1;i<=count;i++)points.push({x:start+direction*length*i/count,y:street});
    points.push({x,y});
    const paths=[];
    for(const [i,p] of points.slice(1).entries()){
      const prev=points[i];
      const line=[prev];
      if(i===count){
        if(north)line.push({x:prev.x,y});
        else{
          if(Math.abs(prev.x-bend)>1)line.push({x:prev.x,y:street+20},{x:bend,y:street+20});
          line.push({x:bend,y});
        }
      }
      if(distance(line.at(-1),p)>0)line.push(p);
      paths.push(pathData(roundedRoad(line.map(q=>({x:(q.x-transform.x)/transform.scale,y:(q.y-transform.y)/transform.scale})))));
    }
    return {points,paths,north};
  }

  function layoutMarkers(frame,hasClusters){
    const detailed=camera.zoom>=(frame.mobile?mobileZoomThreshold:1.35);
    const labels=[], pins=[];
    let itinerary;
    // Keep all five labels in view on the first zoom step. A dragged map follows its anchors.
    const centred=guideLayout&&camera.x===overview.x&&camera.y===overview.y&&camera.zoom<=1.28;
    for(const node of markerPositions){
      const {layer}=node.dataset;
      let x=transform.x+Number(node.dataset.x)*transform.scale;
      let y=transform.y+Number(node.dataset.y)*transform.scale;
      if(centred&&layer==='origin'&&shownPoints.length)itinerary=overviewRoute(frame,pins);
      if(itinerary){
        const index=layer==='origin'?0:layer==='goal'?itinerary.points.length-1:
          Number(layer==='location'?node.dataset.position:node.dataset.step)+1;
        ({x,y}=itinerary.points[index]);
      }
      // Reserve the same two rows even when the saved view omits counts.
      const paired=(fixedOverview||hasClusters)&&!detailed&&(layer==='district'||layer==='cluster');
      const anchored=centred&&layer==='district';
      if(guideLayout&&layer==='district')node.classList.toggle('topic-pin',anchored);
      if(guideLayout&&(layer==='topic'||anchored)){
        node.hidden=false;
        // Reserve space between the three southern labels even with wider fallback fonts.
        const title=node.querySelector('strong,.map-label');
        const narrow=frame.width<350;
        const north=Number(node.dataset.y)<origin.y;
        const fraction=north ? .5 : node.classList.contains('academic') ? .4 : .3;
        const limit=Math.floor(frame.width*fraction)-6;
        node.style.maxWidth=narrow?limit+'px':'';
        if(title){
          const fit=narrow?Math.min(1,limit/Math.max(1,title.scrollWidth)):1;
          title.style.scale=fit<1?fit+' 1':'';
        }
        const halfWidth=node.offsetWidth/2,halfHeight=node.offsetHeight/2;
        if(cameraMode!=='manual'||centred){
          if(frame.width<460||transform.scale<(frame.mobile ? .25 : .34)){
            // The centre label needs more room than the shorter outer labels.
            x=guideColumn(node,frame);
          }
          const gap=halfHeight+24,centre=frame.y+frame.height/2;
          y=y<centre?Math.min(y,centre-gap):Math.max(y,centre+gap);
        }
        if(centred||cameraMode!=='manual'||within(around(x,y,1),frame)){
          x=clamp(x,frame.x+halfWidth,frame.x+frame.width-halfWidth);
          y=clamp(y,frame.y+halfHeight,frame.y+frame.height-halfHeight);
        }
      }else if((fixedOverview&&paired||layer==='topic')&&cameraMode!=='manual'){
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
      const radius=guideLayout&&layer==='goal'?16:layer==='cluster'?13:layer==='checkpoint'?(guideLayout?14:12):9;
      const area=around(x,y,radius);
      const isDistrict=layer==='district';
      node.hidden=(!isDistrict&&!within(area,frame))||(layer==='cluster'&&detailed)||(layer==='program'&&!detailed);
      if(anchored){
        const title=node.querySelector('.map-label');
        title.classList.add('is-placed');
        const rect=title.getBoundingClientRect();
        pins.push({node,area:{left:rect.left-box.left,top:rect.top-box.top,right:rect.right-box.left,bottom:rect.bottom-box.top}});
        continue;
      }
      if(layer==='topic'){
        const half=guideLayout?node.offsetHeight/2:22;
        const rect={left:x-node.offsetWidth/2,right:x+node.offsetWidth/2,top:y-half,bottom:y+half};
        node.hidden=node.hidden||pins.some(pin=>overlap(pin.area,rect));
        if(!node.hidden)pins.push({node,area:rect});
        continue;
      }
      const label=node.querySelector('.map-label');
      if(label){
        label.classList.remove('is-placed');
        const dense=frame.mobile&&comparisonPoints.length>4&&layer==='candidate';
        if(!node.hidden&&!dense)labels.push({node,label,x,y,priority:Number(label.dataset.priority)});
      }
      if(!node.hidden&&!isDistrict&&layer!=='location')pins.push({node,area:layer==='origin'?around(x,y,20):area});
    }
    if(guideLayout&&shownPoints.length){
      // Each route section has a halo and a foreground stroke. Restore the
      // road geometry when the user zooms or recentres on a specific step.
      routes.querySelectorAll('.primary-route').forEach((path,i)=>{
        path.dataset.road??=path.getAttribute('d');
        const d=itinerary?.paths[i]??path.dataset.road;
        path.setAttribute('d',d);
        path.previousElementSibling.setAttribute('d',d);
      });
    }
    const occupied=[...pins,...frame.obstacles.map(area=>({area}))];
    const measured=labels.map(entry=>({...entry,width:entry.label.offsetWidth,height:entry.label.offsetHeight}));
    measured.sort((a,b)=>b.priority-a.priority).forEach(({node,label,x,y,width:w,height:h})=>{
      const district=node.dataset.layer==='district';
      const above=itinerary&&!itinerary.north&&node.dataset.layer==='checkpoint'||
        node.matches('.map-destination[data-action="resume-route"]')&&Number(node.dataset.y)<origin.y;
      const options=district?['center']:above?['top','bottom','left','right']:['bottom','top','left','right'];
      const waypoint=guideLayout&&node.classList.contains('nav-waypoint');
      if(waypoint)options.push('right-up','left-up','right-down','left-down');
      for(const option of options){
        const [side,diagonal]=option.split('-');
        const offset=district?0:17;
        let left=x-w/2, top=y-h/2;
        if(side==='bottom')top=y+offset;
        if(side==='top')top=y-offset-h;
        if(side==='left')left=x-offset-w;
        if(side==='right')left=x+offset;
        // A destination near the screen edge can keep its label above or below the pin.
        const shift=node.matches('.map-destination[data-action="resume-route"]')&&['top','bottom'].includes(side)
          ?clamp(left,frame.x,frame.x+frame.width-w-12)-left:0;
        left+=shift;
        const dy=diagonal?(diagonal==='up'?-h:h):0;
        top+=dy;
        const rect={left,top,right:left+w,bottom:top+h};
        if(!within(rect,frame)||occupied.some(item=>item.node!==node&&overlap(item.area,rect)))continue;
        if(waypoint)label.style.marginTop=dy?dy+'px':'';
        label.style.marginLeft=shift?shift+'px':'';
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
    // A short north/south application route needs room for up to four touch targets.
    const maxFit=frame.mobile?(markers.querySelector('[data-action="agency-step"]')?3.5:2.18):1.68;
    const level=clamp(Math.min(maxFit,usableWidth/(Math.max(180,maxX-minX)*base),usableHeight/(Math.max(112,maxY-minY)*base)),minZoom,maxZoom);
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
    const overviewMap=guideLayout&&cameraMode==='overview'||fixedOverview||hasClusters&&!shownPoints.length&&!comparisonPoints.length;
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
        const stop=stopsByArea[district.id][i];
        layout.set(p.id,stop?xy(stop):{x:x+(columns===4?75:91)*col+17*(row%2),y:y+58*row-(col%2)*9});
      });
    }
    const other=programs.filter(p=>!layout.has(p.id)).sort((a,b)=>a.id.localeCompare(b.id));
    other.forEach((p,i)=>layout.set(p.id,{x:390+(i%10)*84,y:1015+Math.floor(i/10)*52}));
  }

  function segments(program,isSelected,completed,active,direct=false,route=null){
    const goal=layout.get(program.id);
    if(!goal||!program.steps.length)return '';
    // A dashed alternative is one stroke. Splitting at steps restarts the dash pattern
    // and fills the gaps where several routes share the same road.
    const {sections}=route||diagramRoute(origin,goal,isSelected?program.steps.length:0);
    return sections.map((d,i)=>{
      const isDestination=i===sections.length-1;
      const done=isDestination?completed.length===i:completed.includes(i);
      const state=done?'travelled':active===i?'upcoming':'pending';
      const hit=direct?`<path class="road-route route-hit" d="${d}" data-action="resume-route" data-id="${escape(program.id)}"/>`:'';
      return `${hit}${isSelected?`<path class="road-route route-halo" d="${d}"/>`:''}<path data-program="${escape(program.id)}" ${isDestination?'data-arrival=""':`data-step="${i}"`} class="road-route ${isSelected?`primary-route ${state}`:'alternative-route'}" d="${d}"/>`;
    }).join('');
  }

  // Composite journeys: one leg per program, from the origin through each program's district location.
  function journeyLegs(stops){
    const legs=[];
    let from=origin;
    for(const stop of stops){
      const to=layout.get(stop.program.id);
      if(!to)continue;
      const {road,sections,checkpoints}=diagramRoute(from,to,stop.program.steps.length);
      legs.push({stop,from,to,d:sections.join(''),checkpoints,road});
      from=to;
    }
    return legs;
  }

  function renderJourney({journey,categories,category}){
    const legs=journeyLegs(journey.stops);
    const alternatives=(journey.alternatives||[]).map(stops=>journeyLegs(stops));
    shownPoints=legs.flatMap(leg=>leg.road);
    comparisonPoints=alternatives.flatMap(route=>route.flatMap(leg=>leg.road));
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
      return `<span class="map-marker district-label ${d.id} ${category!=='all'&&category!==d.id?'is-muted':''}" ${position(d,'district')}><span class="map-label" data-priority="2">${icon(c.icon)}${escape(categoryLabel(c.name))}</span></span>`;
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
    collectMarkers();
    updateSize();
  }

  const position=({x,y},layer)=>`data-x="${x}" data-y="${y}" data-layer="${layer}"`;
  const label=(text,priority)=>`<span class="map-label" aria-hidden="true" data-priority="${priority}">${escape(text)}</span>`;

  function renderTopics(groups,active,countLabel='기관 자료'){
    highlightDistrict(groups.some(g=>g.id===active)?active:null);
    fixedOverview=true;
    shownPoints=[];
    comparisonPoints=[];
    currentPosition=origin;
    routes.replaceChildren();
    markers.innerHTML=districts.map(d=>{
      const group=groups.find(item=>item.id===d.id);
      if(!group)return '';
      const name=escape(categoryLabel(group.name));
      if(!group.items){
        return `<span class="map-marker map-cluster topic-pin ${d.id}" ${position(d,'topic')} data-topic="${d.id}"><strong>${name}</strong></span>`;
      }
      const count=group.items.length.toLocaleString('ko-KR');
      const symbol=icon(group.icon||d.icon);
      return `<button class="map-marker map-cluster topic-pin ${d.id}" ${position(d,'topic')}
        data-action="directory-topic" data-topic="${d.id}" aria-pressed="${active===d.id}"
        aria-label="${name} ${countLabel} ${count}건">
        <strong>${guideLayout?'':symbol}${name}</strong><span>${guideLayout?symbol:''}${mapNumber(count)}</span></button>`;
    }).join('');
    markers.insertAdjacentHTML('beforeend',`<button class="map-marker map-origin" ${position(origin,'origin')} data-action="profile" aria-label="내 위치 설정">${originIcon}</button>`);
    collectMarkers();
    showOverview();
  }

  function render({programs,categories,visible,studentOverview,alternatives,selected,category,profile,completed,next,guiding,comparing,savedMap,focusedRoute,journey,steady=false,direct=false,application=false}){
    highlightDistrict(focusedRoute||comparing||journey?null:category);
    fixedOverview=steady;
    locatePrograms(programs);
    if(journey){
      renderJourney({journey,categories,category});
      return;
    }
    const destination=selected&&layout.get(selected.id);
    const finished=Boolean(selected?.steps.length&&next<0);
    const route=destination&&selected.steps.length?diagramRoute(origin,destination,selected.steps.length):null;
    shownPoints=route?.road??[];
    // Use the same set of destinations for the numbered pins, routes and camera.
    const routed=direct?new Set([selected?.id,...alternatives.map(p=>p.id)]):null;
    const candidates=routed?visible.filter(p=>routed.has(p.id)):visible.slice(0,6);
    comparisonPoints=comparing?[origin,...candidates.map(p=>layout.get(p.id)).filter(Boolean)]:[];
    currentPosition=(finished&&shownPoints.at(-1))||(guiding&&route?.checkpoints[next])||origin;
    routes.innerHTML=alternatives.filter(p=>p.id!==selected?.id&&p.steps.length).map(p=>segments(p,false,[],null,direct)).join('')
      +(selected&&shownPoints.length?segments(selected,true,completed,guiding?next:null,direct,route):'');

    const districtMarkers=districts.map(d=>{
      const c=categories.find(c=>c.id===d.id)??d;
      const empty=!programs.some(p=>p.category===d.id);
      const muted=category!=='all'&&category!==d.id;
      const className=`map-marker district-label ${d.id} ${muted?'is-muted':''}`;
      const title=escape(categoryLabel(c.name));
      const text=`<span class="map-label" data-priority="${guideLayout?2.5:comparing||focusedRoute||savedMap?2:4}">${guideLayout?'':icon(c.icon)}${title}</span>`;
      return empty||focusedRoute||comparing
        ?`<span class="${className}" ${position(d,'district')}>${text}</span>`
        :`<button class="${className}" ${position(d,'district')} data-action="category" data-category="${d.id}" aria-label="${escape(categoryLabel(c.name))} 분야" aria-pressed="${category===d.id}">${text}</button>`;
    }).join('');
    const clusters=comparing||focusedRoute||savedMap?'':districts.map(d=>{
      const entries=visible.filter(p=>p.category===d.id);
      const name=categories.find(c=>c.id===d.id)?.name??d.name;
      if(!entries.length){
        const closed=studentOverview&&programs.filter(p=>p.category===d.id).length;
        if(closed){
          return `<button class="map-marker map-cluster ${d.id} is-closed" ${position(d,'cluster')} data-action="map-cluster" data-category="${d.id}" aria-label="${escape(categoryLabel(name))} 제도 ${closed}개 모두 마감, 안내 보기"><span>마감</span></button>`;
        }
        return `<span class="map-marker map-cluster ${d.id} is-empty" ${position(d,'cluster')} role="img" aria-label="${escape(categoryLabel(name))} 제도 0개"><span>${mapNumber(0)}</span></span>`;
      }
      return `<button class="map-marker map-cluster ${d.id}" ${position(d,'cluster')} data-action="map-cluster" data-category="${d.id}" aria-label="${escape(categoryLabel(name))} 제도 ${entries.length}개 보기"><span>${mapNumber(entries.length)}</span></button>`;
    }).join('');
    const destinations=visible.map((p,index)=>{
      const point=layout.get(p.id);
      if(!point||p.id===selected?.id||routed&&!routed.has(p.id))return '';
      return `<button class="map-marker map-destination ${escape(districts.some(d=>d.id===p.category)?p.category:'')}" ${position(point,comparing?'candidate':savedMap?'saved':'program')} data-action="${direct?'resume-route':comparing?'compare-route':'map-destination'}" data-id="${escape(p.id)}" aria-label="${escape(p.title)} ${direct?'단계 안내':comparing?'지도에서 선택':'경로 보기'}" ${comparing&&!direct?'aria-pressed="false"':''}><span class="destination-dot">${comparing?mapNumber(index+1):icon(savedMap?'bookmark':'pin')}</span>${(!comparing||index<4)?label(p.title,savedMap?4:1):''}</button>`;
    }).join('');
    const departure=`<${focusedRoute?'span':'button'} class="map-marker map-origin" ${position(origin,'origin')} ${focusedRoute?'':`data-action="profile" aria-label="출발지 ${escape(profile)} 설정"`}>${originIcon}${focusedRoute?label('출발지',3):''}</${focusedRoute?'span':'button'}>`;
    const stops=selected&&shownPoints.length?selected.steps.map((step,i)=>{
      const done=completed.includes(i),current=guiding&&next===i;
      if(comparing)return `<span class="map-marker comparison-stop" ${position(route.checkpoints[i],'location')} aria-hidden="true"></span>`;
      return `<button class="map-marker nav-waypoint ${done?'passed':''} ${current?'target':''}" ${position(route.checkpoints[i],'checkpoint')} data-action="${application?'agency-step':'expand-step'}" data-id="${escape(selected.id)}" data-step="${i}" aria-label="${i+1}단계 ${escape(step.title)}${done?' 확인 완료':current?' 현재 단계':''}" ${current?'aria-current="step"':''}><span class="waypoint-pin">${done?icon('check'):mapNumber(i+1)}</span>${application?label(step.short,current?6:2):current?label('현재 단계',6):''}</button>`;
    }).join(''):'';
    const selectedIndex=visible.findIndex(p=>p.id===selected?.id);
    const goalAction=application?'agency-step':direct?'resume-route':comparing?'compare-route':'map-destination';
    const goal=destination?`<button class="map-marker map-destination chosen-destination" ${position(destination,'goal')} ${guideLayout?`data-guide-topic="${escape(selected.category)}"`:''} data-action="${goalAction}" ${application?`data-step="${selected.steps.length-1}"`:''} data-id="${escape(selected.id)}" aria-label="${escape(selected.title)} ${finished?'단계 확인 완료':direct?'단계 안내':'목적지'}" ${finished?'aria-current="location"':comparing&&!direct?'aria-pressed="true"':''}><span class="destination-dot">${comparing&&selectedIndex>=0?mapNumber(selectedIndex+1):icon(finished?'check':'flag')}</span>${label(application?(finished?'안내 완료':'도착'):guiding?'목적지':selected.title,5)}</button>`:'';
    markers.innerHTML=districtMarkers+clusters+destinations+departure+stops+goal
      +((guiding||finished)&&shownPoints.length?`<span class="map-marker nav-location" ${position(currentPosition,'location')} data-position="${finished?selected.steps.length:next}" aria-hidden="true"></span>`:'');
    collectMarkers();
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
