// Authored fictional scenario, shared by the ChatGPT demo and the in-app fallback.
export const adamDemoId = 'adam-v1';

const details = [
  ['displayName', 'Adam', 'He introduces himself as Adam and uses that name when talking about school, work and his injury.'],
  ['age', '24', 'Adam gives his age while describing his current routine as a student and employee.'],
  ['race', 'White', 'In his own description of his background, Adam identifies as White.'],
  ['gender', 'Male', 'Adam uses male when asked how he describes his gender.'],
  ['city', 'Provo, Utah', 'Most of his weekdays are split between his home in Provo, campus and work.'],
  ['household', 'Lives with four roommates', 'There are five people in the household. They coordinate cooking times around different class and work schedules.'],
  ['livingSituation', 'Shares an apartment in Provo', 'He and his roommates share a kitchen. Adam sets aside part of a shelf for the meals he takes to campus.'],
  ['school', 'Brigham Young University (BYU)', 'Adam attends BYU in Provo. Classes and work both shape his weekday routine.'],
  ['studentStatus', 'yes', 'Adam describes himself as a current BYU student.'],
  ['employer', 'Leventhall Capital', 'Adam identifies Leventhall Capital as the venture firm where he works while attending school.'],
  ['occupation', 'Works at a venture capital firm', 'Adam talks about balancing work at the venture firm with his course schedule.'],
  ['visitReason', 'Adam suspects he may have torn his Achilles tendon', 'The possible tear is Adam’s own explanation for the injury. He wants to ask what happened and what it means for getting back to workouts.'],
  ['symptoms', 'Reports discomfort near his Achilles tendon', 'Adam places the discomfort at the back of his ankle and says it interrupted his usual workouts.'],
  ['symptomTimeline', 'Says a walking boot was prescribed and worn for about four weeks', 'Adam recalls being prescribed the boot after the injury. Roughly four weeks is his estimate of how long he wore it, based on his class schedule at the time.'],
  ['rehabilitation', 'Says he is already doing rehab', 'Adam describes doing ankle-mobility work and writing down how the ankle feels afterward. He wants to bring those observations to his next visit.'],
  ['exercise', 'Researches workouts and enjoys strength training', 'Before the injury Adam liked to compare lifting routines and keep track of gym sessions. Lately his questions have shifted toward returning to activities he enjoys.'],
  ['food', 'Researches diet and plans meals around school and workouts', 'Adam likes comparing high-protein meal ideas that he can prepare in the shared kitchen, portion into containers and take to class or work.'],
  ['sleep', 'Reports good sleep, usually seven to eight hours', 'Adam says a typical weeknight runs from around 11 p.m. to 7 a.m. and that he usually feels rested in the morning.'],
  ['purchases', 'Resistance bands', 'Adam mentions buying a set of resistance bands for his home workout kit. The purchase is part of the fictional shopping history.'],
  ['purchases', 'Meal-prep containers', 'Adam says he bought reusable food containers to pack meals for days when he goes from class to work.'],
  ['communityInvolvement', 'Keeps up with a campus workout group', 'Friends from campus share workout ideas. Adam says he still spends time with them while taking a break from his usual gym sessions.'],
  ['clinicalNarrative', 'Wants to discuss returning to workouts', 'Adam asks how to judge progress during rehabilitation and when to revisit his exercise plans with his clinician.'],
  ['healthTags', 'Achilles tendon concern', 'Adam raises this topic as a concern about an injury. It reflects his account of why he wants a visit.'],
];

export function adamDemoFacts() {
  return details.map(([field,value,context]) => ({field,value,context,source:'sample'}));
}
