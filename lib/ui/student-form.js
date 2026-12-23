import {provinces, STUDENT_FIELDS, REGION_OPTIONS, EMPLOYMENT_OPTIONS} from '../engine.js';
import {esc} from './markup.js';

export function setupStudentForm(form, guideEdition){
  if(guideEdition&&form.elements.namedItem('province')){
    form.querySelector('[data-field="province"]').dataset.field='residence';
    form.elements.namedItem('province').name='residence';
    form.elements.namedItem('district').closest('label').remove();
  }
  const options=values=>[['','미선택'],...values].map(([value,label])=>
    `<option value="${esc(value)}">${esc(label)}</option>`).join('');
  const fields=[
    ['enrollment','학적',[['enrolled','재학 중'],['leave','휴학 중'],['graduate','졸업생']]],
    ...STUDENT_FIELDS.map(({field,label,options:values})=>[field,label,values.map(([v])=>[v,v])]),
    guideEdition?['residence','현재 거주지',REGION_OPTIONS.map(([code,label])=>[code,code==='52000'?'전북 (시·군 미선택)':label])]:
      ['province','거주 시·도',provinces.map(v=>[v,v])],
    ['employment','취업 상태',EMPLOYMENT_OPTIONS]];
  for(const [field,label,values] of fields){
    const select=form.elements.namedItem(field);
    select.innerHTML=options(values);
    form.querySelector(`[data-field="${field}"] .profile-field-label`).textContent=label;
  }
}

export function updateDistrict(form, guideEdition){
  if(guideEdition)return;
  const district=form.elements.namedItem('district');
  district.disabled=!form.elements.namedItem('province').value;
  if(district.disabled)district.value='';
}
