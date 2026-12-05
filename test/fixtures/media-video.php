<?php
declare(strict_types=1);
// Router for `php -S`: serves one stored video through the real Media class.
use SiteCms\{Access,HttpError,Media,Schema,Site,Store,Consent};
define('LORZCMS_CORE',dirname(__DIR__,2).'/packages/lorzcms-core');
define('LORZCMS_ROOT',dirname(__DIR__,2));
require LORZCMS_CORE.'/runtime/bootstrap.php';
$directory=(string)getenv('MEDIA_DIR');
$store=new Store('sqlite:'.$directory.'/cms.sqlite');$store->install();
$id=str_repeat('a',32);
if(!$store->query('SELECT id FROM media WHERE id=?',[$id])->fetch()){
    file_put_contents($directory.'/'.$id.'.mp4',implode('',array_map(static fn($i)=>chr($i%256),range(0,9999))));
    $store->query('INSERT INTO media (id,name,mime,filename,bytes,actor) VALUES (?,?,?,?,?,?)',[$id,'clip.mp4','video/mp4',$id.'.mp4',10000,'test']);
}
$path=parse_url($_SERVER['REQUEST_URI'] ?? '/',PHP_URL_PATH);
if($path==='/checks'){
    header('Content-Type: application/json');
    $schema=new Schema(['page'=>['fields'=>['clip'=>['label'=>'Video','kind'=>'video']]]]);
    $result=['media'=>$schema->fields('page',['clip'=>'/media/'.$id])['clip'],'https'=>$schema->fields('page',['clip'=>'https://example.de/a.mp4'])['clip']];
    try{$schema->fields('page',['clip'=>'javascript:alert(1)']);$result['rejected']=false;}catch(HttpError){$result['rejected']=true;}
    $access=new Access($store,['admin'=>['capabilities'=>[]]]);
    $result['csp_plain']=Consent::csp(new Site($store,$access,['name'=>'X']));
    $result['csp_frames']=Consent::csp(new Site($store,$access,['name'=>'X','frame_sources'=>['https://www.youtube-nocookie.com','http://insecure.example','https://evil.example/path']]));
    echo json_encode($result);return;
}
try{(new Media($store,$directory))->serve($id);}catch(HttpError $error){http_response_code($error->status);echo $error->getMessage();}
