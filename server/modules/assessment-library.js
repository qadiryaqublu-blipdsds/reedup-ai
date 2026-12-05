// Hazır test kitabxanası (4.1). Bilik/bacarıq sualları açar cavabla, iş üslubu sualları 1–5 Likert şkalası ilə.
// QEYD: bu bank daxili istifadə üçündür və peşəkar psixometrik validasiyadan keçməyib — panel bunu HR-a açıq göstərir.

export const DIMENSIONS = {
  logical: 'Məntiqi düşüncə',
  numerical: 'Rəqəmsal düşüncə',
  analytical: 'Analitik qabiliyyət',
  situational: 'Situasiya əsaslı qərarvermə',
  problem_solving: 'Problem həlli',
  work_style: 'İş üslubu',
  teamwork: 'Komanda işi',
  leadership: 'Liderlik',
  time_management: 'Vaxtın idarə edilməsi',
};

const mcq = (id, dim, q, options, answer) => ({ id, dim, type: 'mcq', q, options, answer });
const lik = (id, dim, q, reverse = false) => ({ id, dim, type: 'likert', q, reverse });

const COGNITIVE = [
  mcq('lg1', 'logical', 'Bütün menecerlər həftəlik hesabat yazır. Aysel menecerdir. Hansı nəticə mütləq doğrudur?', ['Aysel həftəlik hesabat yazır', 'Aysel hesabat yazmır', 'Hesabat yazanların hamısı menecerdir', 'Heç biri'], 0),
  mcq('lg2', 'logical', 'Ardıcıllığı davam etdirin: 2, 6, 12, 20, 30, ?', ['40', '42', '44', '36'], 1),
  mcq('lg3', 'logical', 'Əgər yağış yağırsa, yol yaş olur. Yol yaş deyil. Deməli:', ['Yağış yağmır', 'Yağış yağır', 'Yol qurudur, amma yağış yağır', 'Nəticə çıxarmaq olmaz'], 0),
  mcq('lg4', 'logical', 'A > B, B > C və C > D. Hansı ən kiçikdir?', ['A', 'B', 'C', 'D'], 3),
  mcq('lg5', 'logical', 'Hərf ardıcıllığını davam etdirin: A, C, F, J, O, ?', ['T', 'U', 'V', 'S'], 1),
  mcq('lg6', 'logical', 'Bəzi işçilər mühəndisdir. Bütün mühəndislər statistika bilir. Hansı mütləq doğrudur?', ['Bəzi işçilər statistika bilir', 'Bütün işçilər statistika bilir', 'Heç bir işçi statistika bilmir', 'Statistika bilənlərin hamısı mühəndisdir'], 0),
  mcq('nm1', 'numerical', '80 AZN-lik məhsula 15% endirim edilir. Yeni qiymət neçədir?', ['68 AZN', '65 AZN', '70 AZN', '72 AZN'], 0),
  mcq('nm2', 'numerical', 'Aylıq satış 200-dən 250-yə yüksəlib. Artım faizi neçədir?', ['20%', '25%', '50%', '30%'], 1),
  mcq('nm3', 'numerical', '3 əməkdaş işi 12 günə bitirir. Eyni sürətlə 4 əməkdaş neçə günə bitirər?', ['8', '9', '10', '16'], 1),
  mcq('nm4', 'numerical', '12 000 AZN büdcənin 35%-i marketinqə, qalanı 4 layihəyə bərabər bölünür. Hər layihəyə nə qədər düşür?', ['1 950 AZN', '2 100 AZN', '1 800 AZN', '2 600 AZN'], 0),
  mcq('nm5', 'numerical', '4 ayın satışı: 120, 150, 90, 140. Orta aylıq satış neçədir?', ['125', '120', '130', '115'], 0),
  mcq('nm6', 'numerical', '50 AZN-lik qiymət əvvəl 10% artır, sonra 10% azalır. Son qiymət neçədir?', ['50 AZN', '49,5 AZN', '51 AZN', '48 AZN'], 1),
  mcq('an1', 'analytical', 'A şöbəsində 40 nəfərdən 6-sı, B şöbəsində 25 nəfərdən 5-i, C şöbəsində 60 nəfərdən 6-sı işdən çıxıb. Dövriyyə faizi ən yüksək olan hansıdır?', ['A', 'B', 'C', 'Hamısı bərabərdir'], 1),
  mcq('an2', 'analytical', '3 ay ərzində müraciət sayı 500, 400, 300; işə qəbul isə hər ay 10 olub. Ən düzgün nəticə hansıdır?', ['Müraciətin işə qəbula çevrilmə nisbəti artıb', 'Çevrilmə nisbəti azalıb', 'İşə qəbul sayı azalıb', 'Heç bir nəticə çıxarmaq olmaz'], 0),
  mcq('an3', 'analytical', 'Hər gün kofe içən komandaların satışı daha yüksəkdir. Hansı nəticə ən əsaslıdır?', ['Kofe satışı artırır', 'İki göstərici arasında əlaqə var, lakin səbəb-nəticə sübut olunmayıb', 'Yüksək satış kofe istehlakını artırır', 'Kofe içməyən komandalar zəifdir'], 1),
  mcq('an4', 'analytical', 'İşə qəbul kanallarının effektivliyini müqayisə etmək üçün hansı məlumat ən vacibdir?', ['Hər kanaldan gələn müraciət və işə qəbul sayı', 'Yalnız ümumi müraciət sayı', 'Kanalların reklam dizaynı', 'Yalnız sonuncu işə qəbulun mənbəyi'], 0),
  mcq('an5', 'analytical', 'A işi 3 gün çəkir. A bitdikdən sonra B (2 gün) və C (4 gün) paralel başlayır. D (1 gün) B və C bitdikdən sonra başlayır. Layihə minimum neçə günə bitər?', ['8', '10', '7', '9'], 0),
];

const SITUATIONAL = [
  mcq('sj1', 'situational', 'Bu gün təhvil verməli olduğunuz iş var. Həmkarınız təcili kömək istəyir. Ən uyğun davranış hansıdır?', ['Öz işinizin vaxtını və köməyin həcmini qiymətləndirib mümkün olanı təklif edir, lazım olsa rəhbərlə prioriteti dəqiqləşdirirsiniz', 'Dərhal öz işinizi saxlayıb kömək edirsiniz', 'Məşğul olduğunuzu deyib imtina edirsiniz', 'Onun tapşırığını tam öz üzərinizə götürürsünüz'], 0),
  mcq('sj2', 'situational', 'Müştəriyə göndərdiyiniz hesabatda səhv tapırsınız. Nə edirsiniz?', ['Dərhal rəhbərə və müştəriyə bildirib düzəldilmiş versiyanı göndərirsiniz', 'Heç kimin fərq etməyəcəyinə ümid edirsiniz', 'Növbəti hesabatda səssizcə düzəldirsiniz', 'Səhvin başqasından qaynaqlandığını deyirsiniz'], 0),
  mcq('sj3', 'situational', 'İki komanda üzvü arasındakı münaqişə layihəyə təsir edir. Ən uyğun addım?', ['Hər ikisi ilə ayrıca, sonra birlikdə danışıb faktlara əsaslanan razılaşma axtarırsınız', 'Görməzdən gəlirsiniz', 'Haqlı saydığınız tərəfi açıq dəstəkləyirsiniz', 'Hər ikisini dərhal layihədən çıxarırsınız'], 0),
  mcq('sj4', 'situational', 'Narazı müştəri səsini qaldıraraq şikayət edir. Ən uyğun davranış?', ['Sakit dinləyir, problemi dəqiqləşdirir, həll yolu və müddəti bildirirsiniz', 'Eyni tonda cavab verirsiniz', 'Söhbəti dərhal bitirirsiniz', 'Problemi başqa şöbəyə ötürüb nəticə ilə maraqlanmırsınız'], 0),
  mcq('sj5', 'situational', 'Rəhbərin verdiyi göstərişi səmərəsiz hesab edirsiniz. Nə edirsiniz?', ['Tapşırığı başa düşüb alternativ təklifinizi əsaslandıraraq rəhbərlə müzakirə edirsiniz', 'Heç nə demədən öz bildiyiniz kimi edirsiniz', 'Tapşırığı yerinə yetirmirsiniz', 'Həmkarlara şikayət edirsiniz'], 0),
  mcq('ps1', 'problem_solving', 'Bir regionda satış 20% azalıb. İlk addım nə olmalıdır?', ['Məlumatları təhlil edib səbəb barədə fərziyyələri yoxlamaq', 'Dərhal qiymətləri endirmək', 'Regional rəhbəri dəyişmək', 'Növbəti rübü gözləmək'], 0),
  mcq('ps2', 'problem_solving', 'İstehsalda eyni qüsur təkrarlanır. Ən effektiv yanaşma?', ['Kök səbəbi tapmaq üçün prosesi addım-addım yoxlamaq', 'Hər dəfə məhsulu əl ilə düzəltmək', 'Şikayətləri qeydə almamaq', 'Xətti tam dayandırıb gözləmək'], 0),
  mcq('ps3', 'problem_solving', 'Məhdud büdcə ilə 3 layihədən seçim etməlisiniz. Ən əsaslı yanaşma?', ['Layihələri təsir və xərcə görə prioritetləşdirib seçmək', 'Büdcəni bərabər bölmək', 'Ən ucuz layihəni seçmək', 'Hamısını təxirə salmaq'], 0),
  mcq('ps4', 'problem_solving', '5 qutudan biri digərlərindən ağırdır. Tərəzi ilə ağır qutunu dəqiq tapmaq üçün minimum neçə çəki lazımdır?', ['1', '2', '3', '4'], 1),
  mcq('ps5', 'problem_solving', 'Yeni proqram təminatı tətbiq olunub, əməkdaşlar şikayət edir. Ən uyğun addım?', ['Konkret problemləri toplayıb təlim və ya ayarlarla həll etmək', 'Proqramı dərhal ləğv etmək', 'Şikayətləri nəzərə almamaq', 'İstifadəni könüllü edib izləməmək'], 0),
];

const STYLE = [
  lik('ws1', 'work_style', 'İşə başlamazdan əvvəl plan qururam.'),
  lik('ws2', 'work_style', 'Detallara diqqət yetirir, işimi təhvil verməzdən əvvəl yoxlayıram.'),
  lik('ws3', 'work_style', 'Dəyişən şəraitə tez uyğunlaşıram.'),
  lik('ws4', 'work_style', 'Başladığım tapşırıqları sona qədər çatdırıram.'),
  lik('ws5', 'work_style', 'Rutin işlərdə diqqətim tez yayınır.', true),
  lik('tw1', 'teamwork', 'Komanda üzvləri ilə məlumat paylaşmağı vacib sayıram.'),
  lik('tw2', 'teamwork', 'Fikir ayrılığında qarşı tərəfi sonadək dinləyirəm.'),
  lik('tw3', 'teamwork', 'Komandanın uğurunu şəxsi uğurdan üstün tuturam.'),
  lik('tw4', 'teamwork', 'Başqaları ilə işləməkdənsə tək işləməyə üstünlük verirəm.', true),
  lik('tw5', 'teamwork', 'Ehtiyacı olan həmkarlarıma kömək təklif edirəm.'),
  lik('ld1', 'leadership', 'Qeyri-müəyyən vəziyyətdə təşəbbüsü öz üzərimə götürürəm.'),
  lik('ld2', 'leadership', 'Başqalarını ümumi məqsəd ətrafında birləşdirə bilirəm.'),
  lik('ld3', 'leadership', 'Qərarlarımın nəticəsinə görə məsuliyyəti qəbul edirəm.'),
  lik('ld4', 'leadership', 'Başqalarına konstruktiv rəy verirəm.'),
  lik('ld5', 'leadership', 'Qərar verməkdən çəkinirəm.', true),
  lik('tm1', 'time_management', 'Tapşırıqları vacibliyinə görə sıralayıram.'),
  lik('tm2', 'time_management', 'Son tarixlərə əməl edirəm.'),
  lik('tm3', 'time_management', 'İşləri son ana saxlayıram.', true),
  lik('tm4', 'time_management', 'Gün ərzində vaxtımı əvvəlcədən planlaşdırıram.'),
  lik('tm5', 'time_management', 'Eyni anda çox işə başlayıb heç birini bitirmirəm.', true),
];

export const LIBRARY = [
  {
    key: 'cognitive', title: 'Məntiqi, rəqəmsal və analitik düşüncə', time_limit_min: 25,
    description: 'Məntiqi nəticə çıxarma, ədədi hesablamalar və məlumatların təhlili üzrə 17 sual. Hər sualın bir düzgün cavabı var.',
    dimensions: ['logical', 'numerical', 'analytical'], items: COGNITIVE,
  },
  {
    key: 'situational', title: 'Situasiya əsaslı qərarvermə və problem həlli', time_limit_min: 20,
    description: 'İş situasiyalarında ən uyğun davranışın seçilməsi və problem həlli yanaşmaları üzrə 10 sual.',
    dimensions: ['situational', 'problem_solving'], items: SITUATIONAL,
  },
  {
    key: 'work_style', title: 'İş üslubu və davranış profili', time_limit_min: 15,
    description: 'İş üslubu, komanda işi, liderlik və vaxtın idarə edilməsi üzrə 20 ifadə (1–5 şkala). Düzgün/yanlış cavab yoxdur; nəticə özünüqiymətləndirmə profilidir.',
    dimensions: ['work_style', 'teamwork', 'leadership', 'time_management'], items: STYLE,
  },
];

export const LIKERT_LABELS = ['Qətiyyən razı deyiləm', 'Razı deyiləm', 'Neytral', 'Razıyam', 'Tamamilə razıyam'];
