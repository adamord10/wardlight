// Shared vocabulary for the patient's review form, the clinician directory and the optional ChatGPT tool.
const groups = {
  'Demographics': { displayName:'Display name', age:'Age', race:'Self-identified race', ethnicity:'Self-identified ethnicity', gender:'Gender', language:'Preferred language' },
  'Home and household': { streetAddress:'Street address', neighborhood:'Neighborhood', city:'City', area:'Borough', household:'Household composition', livingSituation:'Living situation', familyDynamics:'Family context', caregiving:'Caregiving responsibilities' },
  'School, work and finances': { school:'School', studentStatus:'Student status', employer:'Employer', occupation:'Occupation', workSchedule:'Work schedule', income:'Self-reported household income', economicStrain:'Economic circumstances' },
  'Health history': { visitReason:'Reason for visit', symptoms:'Symptoms', symptomTimeline:'Symptom timeline', rehabilitation:'Rehabilitation', exercise:'Exercise and activity', allergies:'Allergies and reactions', medications:'Medications', medicationOrders:'Prescription orders', medicationList:'Chart medication list', medicationUse:'Medication use', purchases:'Health-related purchases', sleep:'Sleep', food:'Food and diet', gastrointestinal:'Gastrointestinal concerns', headache:'Headache history', diagnoses:'Reported diagnoses', tests:'Tests and results', healthTags:'Health topics', clinicalNarrative:'Additional visit context' },
  'Community': { communityInvolvement:'Community involvement', communityProblems:'Community problems', barriers:'Reported barriers' },
};
const options = {
  area:[['bronx','Bronx'],['brooklyn','Brooklyn'],['manhattan','Manhattan'],['queens','Queens'],['staten-island','Staten Island']],
  studentStatus:[['yes','Student'],['no','Non-student']],
  workSchedule:[['day','Daytime'],['night','Night'],['rotating','Rotating shifts']],
  income:[['lower','Under $50,000'],['middle','$50,000–$99,999'],['higher','$100,000 or more']],
  barriers:[['transport','Transportation'],['pharmacy','Pharmacy hours'],['food','Food access'],['housing','Housing conditions'],['appointments','Appointment access'],['safety','Community safety'],['environment','Environmental concerns']],
};
const multi = new Set(['race','healthTags','barriers']);
export const profileFields = Object.entries(groups).flatMap(([group,fields]) => Object.entries(fields).map(([id,label]) => ({
  id,label,group,type:id==='age'?'number':multi.has(id)?'multi':options[id]?'select':'text',
  ...(options[id]?{options:options[id].map(([id,label])=>({id,label}))}:{}),
})));
export const profileSources = ['chatgpt','chart','patient','sample','archive'];
