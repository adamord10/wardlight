import {profileFields} from './profile.mjs';
import {adamDemoId} from './adam-demo.mjs';

const fields = new Set(profileFields.map(field => field.id));
export const maxProfileBytes = 70 * 1024;
export const draftFactSchema = {
  type:'array',minItems:1,maxItems:80,
  description:'Cover all supported fields for which you have evidence, with distinct facts for separate topics. Omit unknowns. Use catalog option IDs for age, borough, schedule, income band, student status and barriers where applicable.',
  items:{type:'object',properties:{
    field:{type:'string',enum:[...fields],description:'Profile field. Use economicStrain for stated financial circumstances. Use income only for an explicitly supplied amount or range. Use clinicalNarrative for health details outside the listed topics.'},
    value:{type:'string',minLength:1,maxLength:350,description:'A specific value or concise observation. Age as a number string; borough bronx, brooklyn, manhattan, queens or staten-island; income lower, middle or higher for reported <50k, 50–99,999 or >=100k USD; studentStatus yes/no; workSchedule day/night/rotating; barriers transport/pharmacy/food/housing/appointments/safety/environment. Preserve details in context. A question alone does not establish a diagnosis.'},
    context:{type:'string',maxLength:650,description:'Relevant background, timing, frequency, relationship to other details, uncertainty and whether the person reported, asked or purchased something. Use an empty string if no further detail is available.'}
  },required:['field','value','context'],additionalProperties:false}
};
export function normalizeDraftFacts(facts, {fixture} = {}) {
  if (fixture !== undefined && fixture !== adamDemoId) throw new Error('Unknown fictional profile.');
  if (!Array.isArray(facts) || facts.length < 1 || facts.length > 80) throw new Error('Send between one and 80 supported profile facts.');
  const text = (s,max,required=false) => typeof s==='string' && s.length<=max && (!required || Boolean(s.trim())) && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(s);
  const keys = fixture ? ['field','value','context','source'] : ['field','value','context'];
  return facts.map(f => {
    if (!f || !fields.has(f.field) || Object.keys(f).some(k=>!keys.includes(k)) || (fixture && f.source!=='sample') ||
        !text(f.value,350,true) || !text(f.context,650)) throw new Error('Each fact needs a supported field, a value and a short context note.');
    return {field:f.field,value:f.value.trim(),context:f.context.trim(),...(fixture?{source:'sample'}:{})};
  });
}
