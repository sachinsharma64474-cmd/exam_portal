-- Seed exams, subjects, chapters for MP Patwari (extend via admin panel)
insert into public.exams (slug, name, name_hi, description) values
  ('mp-patwari','MP Patwari','एमपी पटवारी','Madhya Pradesh Patwari recruitment exam'),
  ('mppsc','MPPSC','एमपीपीएससी','Madhya Pradesh Public Service Commission'),
  ('mppolice','MP Police','एमपी पुलिस','Madhya Pradesh Police recruitment'),
  ('mpesb','MPESB','एमपीईएसबी','MPESB Group exams'),
  ('mp-tet','MP TET','एमपी टीईटी','MP Teacher Eligibility Test'),
  ('ssc','SSC','एसएससी','Staff Selection Commission'),
  ('railway','Railway','रेलवे','Railway recruitment exams')
on conflict (slug) do nothing;

insert into public.subjects (exam_id, name, name_hi, order_index)
select e.id, s.name, s.name_hi, s.ord
from public.exams e
join (values
  ('mp-patwari','General Knowledge','सामान्य ज्ञान',1),
  ('mp-patwari','MP General Knowledge','मध्य प्रदेश सामान्य ज्ञान',2),
  ('mp-patwari','Mathematics','गणित',3),
  ('mp-patwari','Reasoning','तर्कशक्ति',4),
  ('mp-patwari','Hindi','हिन्दी',5),
  ('mp-patwari','English','अंग्रेज़ी',6),
  ('mp-patwari','Computer Knowledge','कंप्यूटर ज्ञान',7),
  ('mp-patwari','General Science','सामान्य विज्ञान',8)
) as s(exam_slug,name,name_hi,ord) on s.exam_slug = e.slug
on conflict do nothing;
