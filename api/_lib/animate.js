/**
 * 動畫製作（/animate/）的劇本生成：POST /api/animate/script
 *
 * 使用者用幾句話描述故事，這裡請 Gemini 寫成動畫劇本（JSON）。劇本只用動畫引擎會的角色、動作、場景，
 * 畫面由動畫製作的網頁在瀏覽器裡畫出來，換畫風不必重寫劇本。
 *
 * 詞彙表要和動畫製作 repo（chenyu0502/animation-studio）的 js/engine/script.js 一致；
 * 網頁端會再檢查一次劇本，不認得的東西換成最接近的並告訴使用者。
 * 金鑰與錯誤說明沿用旅遊規劃（flights.js 的 resolveKey、describeError）。
 */

import { describeError, resolveKey } from './flights.js';
import { searchJson } from './gemini-search.js';

export const PROMPT_MAX = 300;
const DURATIONS = [8, 12, 16, 20, 24, 30];

/**
 * 寫劇本用的模型順序。不同於旅遊規劃（要上網搜尋）：
 * 2026-11 實測 gemini-3.7-flash（共用的預設模型）不上網時常常超過 120 秒不回應，
 * 而 gemini-3-flash-preview 約 8～12 秒、gemini-3.6-flash 約 13～21 秒，所以把快的排前面。
 * 可用 ANIMATE_GEMINI_MODEL 環境變數指定第一個要試的模型。
 */
export const ANIMATE_MODELS = ['gemini-3-flash-preview', 'gemini-3.6-flash', 'gemini-3.7-flash'];
/** 單一模型最多等 22 秒（實測最慢約 21 秒）：第一個卡住時，還有時間換下一個。 */
export const ANIMATE_MODEL_TIMEOUT_MS = 22000;
/** 整個請求（含劇本不完整時的重試）的時間預算，要小於 vercel.json 的 maxDuration（60 秒）。 */
export const ANIMATE_BUDGET_MS = 52000;
/** 剩下的時間不夠一個模型正常回應時，就不再重試。 */
const MIN_RETRY_MS = 10000;

const VOCAB = `scene（場景）：snow 雪地公園、beach 海邊、city 城市街道、forest 森林、park 草地公園、playground 遊樂場（小朋友玩耍的故事適合；角色可以用 swing 盪鞦韆、pushswing 推鞦韆、slide 溜滑梯、seesaw 蹺蹺板、dome 攀爬架、springer 彈簧小馬、sandbox 沙坑）、room 家裡客廳、classroom 教室（上課、考試、學校的故事用這個；有黑板、課桌椅，坐下會坐椅子）、supermarket 超市（買東西、逛便利商店、賣場的故事用這個；有貨架、飲料冰箱、蔬果攤、收銀台，可搭配 cart 購物車與 push）、sea 海底（魚、章魚、鯊魚等會游的動物會浮在水中；海底不用 weather）、desert 沙漠、mushroom 蘑菇森林（童話、精靈故事也適合）、candy 糖果王國（甜點、零食主題）
time：day 白天、sunset 黃昏、night 晚上
weather：none、snow 下雪、rain 下雨、leaves 落葉、petals 花瓣、stars 星星
mood（決定配樂）：happy 歡樂、playful 俏皮、epic 熱血、calm 溫馨、tense 緊張、sad 感傷
characters.kind：person 人、cat 貓、dog 狗；以及這些動物（四腳身體配上該動物的頭）：rabbit 兔子、bear 熊、panda 熊貓、pig 豬、cow 乳牛、buffalo 水牛、horse 馬、zebra 斑馬、elephant 大象、giraffe 長頸鹿、goat 山羊、monkey 猴子、gorilla 大猩猩、hippo 河馬、rhino 犀牛、moose 麋鹿、crocodile 鱷魚、frog 青蛙、sloth 樹懶；以及這些全身動物（整隻動物的插圖，會跳、搖擺、飛、游）：bird 小鳥、duck 鴨子、chicken 母雞、rooster 公雞、baby-chick 小雞、penguin 企鵝、owl 貓頭鷹（會飛）、parrot 鸚鵡（會飛）、butterfly 蝴蝶（會飛）、swan 天鵝、flamingo 紅鶴、turtle 烏龜、snail 蝸牛、snake 蛇、crab 螃蟹、mouse 老鼠、chipmunk 松鼠、hedgehog 刺蝟、kangaroo 袋鼠、tiger 老虎、t-rex 恐龍（暴龍）、sauropod 雷龍（長脖子恐龍）、honeybee 蜜蜂（會飛）、spider 蜘蛛、bat 蝙蝠（會飛）、dragon 龍（會飛）、skeleton 骷髏、slime 史萊姆、dolphin 海豚、shark 鯊魚、tropical-fish 魚、blowfish 河豚、octopus 章魚（海中動物在半空中游）（全部角色最多 8 個；故事點名的角色和動物都要出現，不要合併或省略）
characters.kind 也可以寫更精確的動物：shiba 柴犬、husky 哈士奇、wolf 狼（都算狗）、fox 狐狸（算貓）、deer 鹿、donkey 驢、alpaca 羊駝、bull 公牛；恐龍要寫出種類：t-rex 暴龍、velociraptor 迅猛龍、triceratops 三角龍、stegosaurus 劍龍、parasaurolophus 鴨嘴龍、sauropod 雷龍（不要全部寫成 t-rex；其他恐龍寫最接近的：甲龍→stegosaurus、棘龍／異特龍→t-rex、禽龍→parasaurolophus、蛇頸龍→sauropod；翼龍會畫成會飛的龍）；魚可以直接在 kind 寫中文魚種（小丑魚、藍倒吊、金魚、錦鯉、鬥魚、獅子魚、鮪魚、旗魚、食人魚、鮟鱇魚、翻車魚、比目魚…），蛇可以寫眼鏡蛇；3D 畫風會換成對應的 3D 模型。人物的 name 寫職業（醫生、護士、廚師、工人、農夫、老師、老闆、警察、牛仔、海盜、忍者、巫師、女巫、騎士、國王、公主）時，3D 動畫風會穿上對應的服裝
characters 其他欄位：id（英文短代號）、name（台灣繁體中文名字）、color（衣服或毛色，上面那些動物不用填，會照動物的顏色：red orange yellow green teal blue navy purple pink brown black white gray cream）、size（small、normal、big；小孩用 small）、hair（人才有：short long spiky sidepart fringe bowl slick curlytop mohawk bun pigtails ponytail twintails braid braids curly wavy bald；sidepart 旁分、fringe 碎瀏海、bowl 西瓜皮、slick 後梳、curlytop 捲瀏海、mohawk 莫霍克，這六款是男生短髮；ponytail 單馬尾、twintails 雙馬尾、braid 辮子、braids 雙辮子、curly 捲髮、wavy 波浪捲）、hairColor、voice（配音：boy 小男孩、girl 小女孩、man 男人、woman 女人、old-man 爺爺、old-woman 奶奶；貓填 cat、狗填 dog；其他動物可愛的填 cat、憨厚的填 dog）、x（起始位置 0～100，0 是畫面最左；-10 是左邊畫面外、110 是右邊畫面外，晚一點才登場的角色放這裡）、facing（left、right）人物揹書包、背包時在角色寫 wear：["backpack"]（可寫成 [{"kind":"backpack","color":"blue"}] 指定顏色），會揹在背上；不要用 props 的 backpack 加 holder 表示揹著（那是拿在手上）。服裝會配合活動自動換：踢足球穿球隊服、打籃球穿籃球背心、在房間睡覺穿睡衣、下雪的戶外穿羽絨外套、海邊與海底穿泳裝、游泳一定穿泳裝（衣服顏色照 color）；故事需要特別的服裝時在人物寫 outfit：casual 休閒、sport 運動服、soccer 足球隊服、basketball 籃球背心、swimsuit 泳裝、pajamas 睡衣、puffer 羽絨外套、coat 長大衣、sweater 毛衣、suit 西裝、uniform 學生制服（男）、skirt 襯衫百褶裙（女）、dress 洋裝（女）、chef 廚師服、doctor 醫師袍、worker 工作服、soldier 軍裝、kimono 和服、cowboy 牛仔、pirate 海盜、ninja 忍者、knight 騎士盔甲、mage 魔法袍；寫了 outfit 就不會自動換；角色建立時選好服裝的班底平常穿原本的服裝，遇到海邊、游泳、球類、睡覺、下雪一樣會自動換裝。
actions.do：idle 站著、walk 走到、run 跑到、sneak 躡手躡腳走到、chase 追（to 填對象 id）、flee 逃跑（to 填位置）、jump 跳、wave 揮手、cheer 歡呼、dance 跳舞、talk 說話（text 填台詞）、laugh 大笑、cry 哭、angry 生氣跺腳、roar 吼叫（猛獸、恐龍；巨大的吼聲加畫面震動，還在畫面外時只聽得到聲音）、surprised 嚇一跳、think 思考、shrug 攤手（無奈、無言、沒辦法）、point 指向（target）、sit 坐下（人一定坐在椅子、沙發、長椅或沙灘墊上；海邊坐下會坐在遮陽傘下的沙灘墊上休息，腿往前伸直：prop 填座位道具的 id，角色會自己走過去再坐；沒有座位時會自動在場景放一張，所以想坐哪裡就先在 props 放 chair、sofa、bench 或 beachmat；貓狗不用）、sleep 睡覺、fall 跌倒、spin 轉圈、dribble 運球（拿著籃球用手拍；prop 填足球就是用腳盤球；to 填位置就邊運球邊走過去；拿著籃球走、跑會自動運球）、shoot 投籃（prop 填籃球；會運球走到籃框前跳起來雙手投籃；有時候會投不進（打框彈出來），故事要一定沒進就填 miss: true、一定進就填 miss: false，不填就隨機有進有不進；籃球一定用 shoot 投籃，不要用 throw 丟，也不要用 kick 踢；沒有籃框會自動放一個；故事說灌籃、扣籃一定要加 dunk: true，說上籃加 layup: true，說快攻再加 fastbreak: true，沒加就只是普通跳投）、guard 籃球防守（target 填防守的人）、steal 抄截（target 填拿球的人）、rebound 搶籃板（別人投籃之後）、block 蓋火鍋（target 填投籃的人）、boxout 卡位、screen 擋拆（target 填拿球的隊友）、kick 踢（prop 填球；足球一定用 kick 踢，不要用 throw 丟；球在腳邊、踢出去貼著地面飛；兩個人以上踢足球是互相傳球，target 填要傳給誰，不填會傳給最近的人；只有一個人時會自動改成盤球，有時候花式）、swim 游泳（to 填位置就游過去；會自動換上泳裝；海底場景 sea 在水中游；海邊 beach 會先走進背景的海裡再游，to 照樣填位置；其他場景在水面上游，身邊會有一片水；在海邊戲水、游泳一定用 swim，不要用 walk）、撿貝殼用 pickup（prop 填 shell 或不填，會在腳前面的沙灘上放一顆貝殼，角色走過去彎腰用手撿起來；撿好幾次就寫好幾個 pickup，每次一顆新的）、潛水或浮潛也用 swim（do 可以直接寫「潛水」或「浮潛」，會自動戴上蛙鏡和呼吸管、換泳裝，不用另外設定配件）、pedalboat 騎腳踏船（海邊會先自己走進背景的海裡再坐上天鵝腳踏船，兩腳輪流踩踏板，不用另外寫 walk、swim 或 sit；to 填位置就騎過去；船自動準備好，不用放在 props；會自動換上泳裝；腳踏船、天鵝船一定用 pedalboat，不要用 kayak；約 5～7 秒）、bananaboat 坐香蕉船（海邊會先自己走進背景的海裡再跨坐上香蕉船，前面的快艇用繩子拉著走，不用另外寫 walk、swim 或 sit；好幾個人一起玩就每個人各寫一個 bananaboat、t 寫一樣，會自動坐同一條船排好位子；to 填位置整條船就開過去；香蕉船和快艇自動準備好，不用放在 props，開快艇的船長也會自動加上，不用另外寫角色；會自動換上泳裝；香蕉船一定用 bananaboat；約 6～8 秒）、sup 立槳（站立式划槳：海邊會先自己走進背景的海裡再站上立槳板，雙手握單頭長槳往後划，不用另外寫 walk、swim 或 surf；to 填位置就划過去；板子和槳自動準備好，不用放在 props；會自動換上泳裝；立槳、SUP 一定用 sup，不要用 surf 或 kayak；約 5～7 秒）、kayak 划獨木舟（海邊會先自己走進背景的海裡再坐進獨木舟，雙手用雙頭槳左右輪流划，不用另外寫 walk、swim 或 sit；to 填位置就划過去；船和槳自動準備好，不用放在 props；會自動換上泳裝；划船、划獨木舟一定用 kayak；約 5～7 秒）、jetski 騎水上摩托車（海邊會先自己走進背景的海裡再跨坐上車，雙手握把手開過去，不用另外寫 walk、swim 或 sit；to 填位置就開過去；車子自動準備好，不用放在 props；會自動換上泳裝；騎水上摩托車一定用 jetski；約 4～6 秒）、surf 衝浪（站在衝浪板上乘浪；海邊會先自己走進背景的海裡再站上板子，不用另外寫 walk 或 swim；to 填位置就沿著浪滑過去；會自動換上泳裝、自動有衝浪板，不用放在 props；衝浪一定用 surf，不要用 swim；約 4～6 秒）、flykite 放風箏（prop 填風箏 kite，可以不填，會自動給一只；風箏飛到天上，手舉高拉著線；to 填位置就邊走邊放，風箏在後面跟著；結束時收回手上；放風箏一定用 flykite，不要用 throw 或 hold；約 4～6 秒；好幾個人一起放就各寫一個 flykite，每人一只）、build 堆沙堡（prop 填沙堡 sandcastle，可以不填，會自動在旁邊放一座；蹲在沙堡旁邊用雙手拍沙子，沙堡從平的沙慢慢堆成有塔、城門、小紅旗的城堡；好幾個人可以一起堆同一座，會一人一邊；堆沙堡一定用 build，不要用 pickup 或 roll；約 3～6 秒）、玩飛盤用 throw 丟（prop 填飛盤 frisbee，target 填要丟給誰；用手丟、平平地飛過去，對方會自己伸手接住拿在手上，不用另外寫接住；要丟回來就換對方寫 throw；飛盤不要用 kick 踢）、volley 打排球（prop 填排球 volleyball；排球一定用 volley 用手打，不要用 kick 踢、也不要用 throw 丟；雙手在頭上把球托、拍出去，高高的弧線飛給 target，對方接著寫 volley 就會直接打回來，不落地；兩個人以上互相傳球，沒寫 target 會傳給最近的人；一個人時自己往上托球；每一下約 1.2 秒）、trick 足球花式（prop 填足球；腳挑起球、胸口停球、顛球再凌空踢出去，約 3 秒；一個人玩足球時適合用）、throw 丟（prop、target；同時砸中好幾個人時 target 填陣列，例如 ["a","b"]；target 也可以填雪人道具的 id）、pickup 撿起（prop）、give 給（prop、target）、eat 吃（prop）、hug 擁抱（target）、look 看向（target）、duck 蹲下閃躲（丟過來的東西會從頭上飛過，繼續飛去打中後面的雪人）、roll 滾雪球（prop 填雪球 id；滾越久雪球越大，滾 8 秒以上就是巨型雪球）、lift 舉起（prop；巨型雪球也舉得起來，之後用 throw 丟出去）、open 打開（prop 填 chest 寶箱或 gift 禮物的 id，角色會自己走過去打開；裡面的道具這時才跳出來）、photo 幫人拍照（target 填被拍的人，可以是陣列，不填就是其他所有人；拍照的人會自己走到另一端、雙手舉相機，被拍的人自己聚在一起，不用另外寫 walk；相機會自動準備，不用放在 props）、board 上車（prop 填交通工具的 id，例如 schoolbus、bus；角色會自己先在車門前排好隊、再一個接一個踏上車（不會揮手），之後就在車裡跟著車開走，不用另外寫 walk；排隊上車時每個人各寫一個 board，時間寫一樣就好，會自動排成一列依序上；上車的人之後不要再寫動作）、water 澆水（澆花、澆菜；澆水壺會自動準備，不用放在 props）、plant 播種（種花、種菜）、harvest 採收（摘菜、拔蘿蔔）、phone 講電話（手機會自動準備；要說的話另外寫 talk）、push 推東西（推車、推箱子、推購物車 cart）、read 看報紙（看書、讀報：雙手拿著攤開低頭看，可以坐著看；報紙會自動準備，看書時 prop 填 book 或不填、do 寫「看書」就會拿一本書；看考卷 prop 填 exam）、swing 盪鞦韆（會自己走過去坐上鞦韆，越盪越高再慢慢停下來；dur 至少 5 秒；鞦韆會自動放好，不用寫 props；盪的時候可以同時寫 talk）、pushswing 推鞦韆（target 填坐在鞦韆上的人；會自己走到他後面，每次盪回來推一把；和對方的 swing 寫同樣的 t、dur，至少 6 秒；不要用 push）、seesaw 玩蹺蹺板（兩個人各寫一個，t、dur 一樣，至少 6 秒；會自己走過去坐兩頭，輪流一上一下；蹺蹺板會自動放好，不用寫 props）、dome 爬攀爬架（爬到頂端坐著揮手再爬下來，至少 7 秒；一座最多 2 人）、springer 騎彈簧小馬（搖搖馬；一隻 1 人，至少 5 秒）、sandbox 在沙坑玩沙（一座最多 2 人，至少 5 秒；海邊堆沙堡用 build）——這三種設施也會自動放好，不用寫 props、slide 溜滑梯（會自己爬上梯子、坐著溜下來再站起來；dur 至少 5 秒；溜滑梯會自動放好，不用寫 props；好幾個人會輪流溜，每人多留 3 秒；不要再另外寫走過去、爬上去的動作）、hula 玩呼拉圈（呼拉圈套在腰上一直轉；呼拉圈會自動準備，不用放在 props；約 3～6 秒）
actions 欄位：t（開始秒數）、who（角色 id）、do、dur（秒數，可省略）、to（移動類：位置 0～100、-10 或 110（走出畫面），或角色、道具的 id）、target（對象角色 id，throw 可以填陣列）、prop（道具 id）、text（台詞）
props.kind：ball 球、snowball 雪球、fish 魚、bone 骨頭、gift 禮物、cake 蛋糕、flower 花、balloon 氣球、star 星星、heart 愛心、book 書、apple 蘋果、icecream 冰淇淋、umbrella 雨傘、banana 香蕉、strawberry 草莓、watermelon 西瓜、grapes 葡萄、carrot 紅蘿蔔、bread 麵包、burger 漢堡、pizza 披薩、donut 甜甜圈、cookie 餅乾、lollipop 棒棒糖、candy 糖果、riceball 飯糰、dumpling 餃子、milk 牛奶、drink 熱飲、sushi 壽司、teddy 泰迪熊、kite 風箏、soccer 足球、basketball 籃球、volleyball 排球（沙灘排球）、frisbee 飛盤、shell 貝殼（海螺）、sandcastle 沙堡（大型，放在沙灘上；有人 build 時才慢慢堆起來，沒人堆就是堆好的）、guitar 吉他、drum 鼓、crayon 蠟筆、pencil 鉛筆、backpack 書包、crown 皇冠、wand 魔法棒、key 鑰匙、letter 信、sunflower 向日葵、rose 玫瑰、bouquet 花束、phone 手機、newspaper 報紙、exam 考卷（試卷、作業單、一張紙；A4 大小）、hulahoop 呼拉圈、camera 相機、gem 寶石、trophy 獎盃、popper 拉炮、lantern 燈籠、skateboard 滑板、hotdog 熱狗、fries 薯條、croissant 可頌、pancake 鬆餅、waffle 格子鬆餅、cupcake 杯子蛋糕、chocolate 巧克力、steak 牛排、chicken 雞腿、bacon 培根、egg 蛋、soup 一鍋湯、orange 橘子、greenapple 青蘋果、tomato 番茄、eggplant 茄子、broccoli 花椰菜、pepper 青椒、lettuce 青菜、avocado 酪梨、coconut 椰子、fishingrod 釣竿、worm 蟲（魚餌）、soda 汽水（飲料、可樂、果汁）、mushroom 蘑菇、cheese 起司、friedegg 荷包蛋、chopsticks 筷子、fork 刀叉、spoon 湯匙、chili 辣椒、jar 罐子（果醬）、bottle 瓶子、pumpkin 南瓜、corn 玉米；大型（只能放在地上當場景擺設，不能撿、丟、送、吃）：hoop 籃球架（打籃球時放一個在場邊，籃框朝畫面中間）、snowman 雪人（笑咪咪的，被雪球打中帽子會飛掉，之後就沒有帽子）、car 汽車、policecar 警車、racecar 跑車、suv 休旅車、bus 公車、taxi 計程車、ambulance 救護車、schoolbus 校車、tram 電車（火車）、trafficlight 紅綠燈、stopsign 停車標誌、cone 三角錐、bicycle 腳踏車、scooter 滑板車、xmastree 聖誕樹、campfire 營火、chest 寶箱（箱子，可以 open 打開）、chair 椅子（坐 1 人）、sofa 沙發（最多坐 4 人）、bench 長椅（坐 2 人）、beachmat 沙灘墊（有遮陽傘，坐在地上休息，最多坐 3 人；海邊坐下會自動放在背景的洋傘下）、boat 小船、dock 碼頭、bed 床、plant 盆栽、door 門、toilet 馬桶、bathtub 浴缸、trashcan 垃圾桶、tree 樹、pinetree 松樹、palmtree 椰子樹、cactus 仙人掌、rock 石頭
props 欄位：id、kind、x（在地上的位置）或 holder（一開始拿在誰手上）、color；交通工具（car、policecar、racecar、suv、bus、taxi、ambulance、schoolbus、tram）可以開進場、開走：arrive（幾秒時開到 x 停下）、leave（幾秒時開走）、from（left 或 right，從哪一邊開進來，預設 left），例如等公車的故事讓公車 arrive 開進站，大家用 board 上車後再 leave 開走（上車一定要用 board，不要用 walk 走出畫面）；in（放在哪個 chest 寶箱或 gift 禮物裡，填它的 id：一開始看不到，那個容器被 open 打開時才跳出來，例如打開寶箱發現寶石，寶石寫 "in":"chest1"，不要直接擺在地上）；appear（幾秒時才突然出現，例如變魔術變出來的東西）
effects.kind：impact 撞擊、sparkle 閃亮、hearts 愛心、confetti 彩帶、question 問號、exclaim 驚嘆號、zzz 睡覺、sweat 汗滴、smoke 一陣煙；以及頭上冒出的動態表情：idea 靈光一閃、music 音符、fire 熱血火焰、star 閃亮星星、love 愛心眼、cry 大哭、lol 笑翻、shock 嚇壞、thinking 思考中、mindblown 腦袋爆炸、party 派對、clap 拍手、strong 加油、angry 氣炸、ghost 鬼、hundred 一百分；天空特效：fireworks 煙火、rainbow 彩虹、lightning 閃電；effects 欄位：t、kind、at（角色 id）
camera.shot：wide 全景、medium 中景、close 特寫；camera 欄位：t、shot、on（角色 id，全景不用）
captions 欄位：t、dur、text（台灣繁體中文，12 字以內）、pos（top、bottom、center）`;

const EXAMPLE = `{"title":"公園的球","duration":10,"mood":"happy","scene":"park","time":"sunset","weather":"none",
"characters":[{"id":"kid","kind":"person","name":"小明","voice":"boy","color":"green","size":"small","hair":"short","x":20,"facing":"right"},{"id":"dog","kind":"dog","name":"旺財","voice":"dog","color":"brown","x":32,"facing":"right"}],
"props":[{"id":"ball","kind":"ball","holder":"kid"}],
"actions":[{"t":0.5,"who":"kid","do":"talk","text":"旺財，去撿！","dur":1.4},{"t":2.0,"who":"kid","do":"throw","prop":"ball"},{"t":2.6,"who":"dog","do":"run","to":"ball","dur":1.3},{"t":4.0,"who":"dog","do":"pickup","prop":"ball"},{"t":4.9,"who":"dog","do":"run","to":"kid","dur":1.3},{"t":6.4,"who":"dog","do":"give","prop":"ball","target":"kid"},{"t":7.8,"who":"kid","do":"laugh","dur":1.2},{"t":7.8,"who":"dog","do":"jump"},{"t":8.7,"who":"dog","do":"dance","dur":1.3}],
"camera":[{"t":0,"shot":"medium","on":"kid"},{"t":2.5,"shot":"wide"},{"t":4.8,"shot":"medium","on":"dog"},{"t":7.6,"shot":"wide"}],
"captions":[{"t":8.4,"dur":1.6,"text":"好狗狗！","pos":"top"}],
"effects":[{"t":7.9,"kind":"hearts","at":"dog"}],
"note":""}`;

const SYSTEM_INSTRUCTION = `你是短篇動畫的編劇與分鏡師。使用者用幾句話描述故事，你把它寫成動畫引擎看得懂的劇本 JSON。
動畫引擎只會下面這些東西，劇本只能使用它們：
${VOCAB}

寫劇本的規則：
1. 故事要有起承轉合：開場交代角色與場景 → 發展 → 最精彩的一刻（追逐、丟中、驚喜）→ 溫暖或好笑的結尾（歡呼、擁抱、一起吃、一起睡）。
2. 每個角色都要有事做；同一個角色的動作不要重疊（下一個動作的 t 要大於等於上一個的 t + dur）。
3. 要和別人互動（hug、give、talk 給某人聽）之前，先用 walk、run 移動到對方旁邊。
4. 丟東西用 throw，道具要先在手上（holder）或先 pickup；丟雪球不用事先準備，prop 填 snowball 即可。
5. 鏡頭 3～6 個：從 wide 開始，在重要時刻用 medium 或 close 對準角色，最後回到 wide。
6. 台詞（talk 的 text）每句 14 字以內；字幕 1～2 句，12 字以內；全部用台灣繁體中文。台詞要像真人當下會說的話：對別人說的、對剛發生的事的反應；不要預告或解說自己接下來的動作（例如「看我的抄截！」「我要灌籃了！」「看我的厲害！」），使用者的故事裡有寫這句才用。
7. 使用者要的東西引擎沒有時，用最接近的代替（例如獅子→老虎，狐狸、狼→狗，餐廳→家裡客廳，水族館→海底），並在 note 用一句話說明替換了什麼；沒有替換時 note 留空。
8. 故事裡有「出現、找到、回來、離開」時，用畫面外的位置：例如走失的貓一開始放在 110，被找到時才 walk 進來；離開的角色最後 walk 到 -10 或 110。猛獸突然出現追人（例如「吼的一聲，暴龍出現，大家被追著跑」）：暴龍先放在畫面外，登場前 1 秒寫 roar（還在畫面外，聲音先到），接著 chase 從畫面外慢慢追進來（dur 3 秒左右），被追的人在暴龍一露面（chase 開始後約 1 秒）就 flee 逃跑，不要等暴龍追到身邊才跑。
9. title 是 12 字以內的片名。
10. 忠於故事：使用者寫到的每一個事件、動作、結果都要演出來，照故事的順序，一件都不能省略，也不要自己加故事沒有的情節（開場、結尾的小動作可以補）。寫完逐句對照使用者的描述檢查一次。
11. 「從一開始就在旁邊做某件事」「同時」這類背景動作：從 t=0（或故事說的時間）開始，和其他角色的動作同時進行，dur 一直延續到故事說的時間點。例如妹妹一開始就在滾雪球、滾到最後變成巨型雪球：roll 從 t=0 開始，dur 一直到要舉起來之前。
12. 閃躲：被丟的人 duck 的 t 比對方 throw 的 t 晚 0.2 秒、dur 1.2（雪球飛到時正好蹲著）；故事說雪球打到後面的東西時，把那個東西（例如 snowman）放在被丟的人背後（從丟的人看過去更遠的地方）。
13. 互丟、混戰：兩人輪流 throw，每 0.6～0.9 秒一次，至少來回 4 次。互瞪用 angry 或 look，target 填對方。
14. 一次砸中好幾個人：throw 的 target 填陣列；被砸中的人接著 fall。坐在地上笑：先 sit（dur 約 1 秒），緊接著 laugh，會繼續坐著笑。
15. 籃球：
- 灌籃寫 {"do":"shoot","dunk":true,"prop":"籃球 id","dur":3.5}，從跑過來、起跳、扣籃、掛框到落地都包含在這一個動作裡，前面不要再寫跑到籃框旁邊（人會在離籃框 50 以外的地方起跑），這 3.5 秒內同一個人不要排別的動作，歡呼、說話排在灌籃結束之後。灌進的那一球對手不要寫 block；故事說灌籃被蓋掉才寫 block，灌籃加 miss: true。上籃一樣（layup: true，dur 2.8）。
- 兩個人以上打球就是比賽：每個下場的人在 characters 加 team（"A" 或 "B"），兩隊人數差不多；同隊互相 throw 傳球，對手 guard 防守、steal 抄截、block 蓋火鍋、rebound 搶籃板，不要站著看。沒寫到的時間系統會自動讓大家防守和跑位，所以不用寫 idle、look，也不要從頭到尾只寫拿球的人。
- 球員的 x、to 都在 10～90 之間，快攻也一樣，不要寫到畫面外（跑到畫面外是離場）。
- 場上只喊隊友之間真的會喊的短句：「這裡！」「傳給我！」「快攻！」「回防！」「守住他！」「籃板！」，進球後「好球！」「漂亮！」。抄截、過人、蓋火鍋、灌籃之前不說話（說了對手就知道了），做到之後再由隊友叫好；沒必要就不說，整場 1～3 句就夠。
- 比賽的鏡頭用 wide，才看得到籃框和所有人；只有最後慶祝才用 medium 或 close。
16. 使用者指定的秒數最多 30 秒；事件多的故事把時間排滿，每個事件至少 1 秒讓觀眾看清楚。
只回覆一個 JSON 物件，不要其他文字。格式範例：
${EXAMPLE}`;

/** 檢查並整理輸入；有問題時回傳錯誤訊息。 */
export function parseInput(input) {
  const prompt = String(input?.prompt ?? '').trim();
  if (!prompt) return { error: '請描述你想看的故事' };
  if ([...prompt].length > PROMPT_MAX) return { error: `故事描述最多 ${PROMPT_MAX} 字` };
  const d = Math.round(Number(input?.duration) || 12);
  return { value: { prompt, duration: DURATIONS.includes(d) ? d : 12 } };
}

export function buildPrompt(v) {
  return `故事：${v.prompt}\n\n長度：${v.duration} 秒（duration 填 ${v.duration}，所有時間都在 0～${v.duration} 秒之內，結尾留 1～2 秒給歡呼或字幕）。`;
}

/** 模型回的劇本最基本的檢查：要是物件、要有角色與動作。細部的修正交給網頁端。 */
export function looksLikeScript(data) {
  return !!data && typeof data === 'object' && Array.isArray(data.characters) && data.characters.length > 0 && Array.isArray(data.actions) && data.actions.length > 0;
}

const PLAY = '抄截|抄球|搶球|灌籃|扣籃|上籃|投籃|過人|運球|蓋火鍋|火鍋|快攻|三分|表演|厲害';
const ANNOUNCE = new RegExp(`看我的|看我(來|怎麼)?(${PLAY})|看(好|仔細|清楚)了|我(現在|準備|這就)?(要|來|去)(${PLAY})`);
/**
 * 打籃球時沒有人會先預告自己的動作（「看我的抄截！」「我要灌籃了！」），AI 還是寫了就拿掉那句台詞；
 * 使用者的故事裡自己寫的保留
 */
export function dropAnnouncements(script, story = '') {
  const plain = (v) => String(v ?? '').replace(/[\s，。！？!?,.、~～「」]/g, '');
  if (!Array.isArray(script.props) || !script.props.some((p) => p?.kind === 'basketball')) return script;
  const told = plain(story);
  const actions = script.actions.filter((a) => !(a?.do === 'talk' && ANNOUNCE.test(String(a.text ?? '')) && !told.includes(plain(a.text))));
  return actions.length ? { ...script, actions } : script;
}

/**
 * @param {object} input { prompt, duration }
 * @param {Record<string,string|undefined>} env
 * @param {{ geminiKey?: string|null }} ctx
 * @param {{ search?: typeof searchJson }} [deps] 測試用
 */
export async function animateScriptHandler(input, env = {}, ctx = {}, deps = {}) {
  const { search = searchJson, now = Date.now } = deps;
  const parsed = parseInput(input);
  if (parsed.error) return { status: 400, body: { error: parsed.error } };
  const key = resolveKey(env, ctx);
  if (!key) return { status: 200, noStore: true, body: { available: false, reason: '網站尚未設定 Gemini 金鑰，請在下方填入你自己的金鑰。' } };

  let lastError = null;
  // 兩次嘗試共用同一個截止時間，整個請求才不會超過 Vercel 的 60 秒上限
  const deadline = now() + ANIMATE_BUDGET_MS;
  // 偶爾會回不完整的劇本：最多試兩次
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0 && deadline - now() < MIN_RETRY_MS) break;
    let result;
    try {
      result = await search({
        apiKey: key.apiKey,
        model: env.ANIMATE_GEMINI_MODEL,
        models: ANIMATE_MODELS,
        perModelTimeoutMs: ANIMATE_MODEL_TIMEOUT_MS,
        deadline,
        systemInstruction: SYSTEM_INSTRUCTION,
        prompt: buildPrompt(parsed.value),
        search: false,
        temperature: 0.9,
        thinking: 'low', // 2026-12 實測：預設思考程度要 18～36 秒，low 約 7 秒，劇本內容差不多
      });
    } catch (err) {
      lastError = err;
      if (/JSON/i.test(String(err?.message))) continue;
      return { status: 200, noStore: true, body: { available: false, reason: describeAnimateError(err, key.source) } };
    }
    if (looksLikeScript(result.data)) {
      const { note = '', ...script } = result.data;
      script.duration = parsed.value.duration;
      return { status: 200, noStore: true, body: { available: true, script: dropAnnouncements(script, parsed.value.prompt), note: String(note ?? '').slice(0, 200), model: result.model } };
    }
    lastError = new Error('劇本格式不完整');
  }
  return { status: 200, noStore: true, body: { available: false, reason: describeAnimateError(lastError, key.source) } };
}

/** 動畫製作沒有「改用 claude.ai 查詢」，錯誤說明改成這裡的下一步 */
export function describeAnimateError(err, keySource) {
  const msg = String(err?.message ?? '');
  if (/劇本格式不完整|JSON/i.test(msg)) return 'AI 寫的劇本不完整，請再按一次「生成動畫」，或把故事寫得具體一點。';
  return describeError(err, keySource).replace(/，也可以到「設定 → Gemini 金鑰」[^，。]*/, '').replace(/，或按「改用 claude\.ai 查詢」。?/, '。').replace(/請按「改用 claude\.ai 查詢」。?/, '請稍後再試。');
}
