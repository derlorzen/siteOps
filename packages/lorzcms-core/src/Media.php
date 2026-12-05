<?php
declare(strict_types=1);
namespace SiteCms;

final class Media {
    /** Accepted upload types. Videos are streamed with byte ranges so mobile browsers can seek and play them. */
    public const TYPES=['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp','application/pdf'=>'pdf','video/mp4'=>'mp4','video/webm'=>'webm','video/quicktime'=>'mov'];
    public const IMAGE_TYPES=['image/jpeg','image/png','image/webp'];
    public const VIDEO_TYPES=['video/mp4','video/webm','video/quicktime'];
    public const MAX_FILE=10*1024*1024;
    public const MAX_VIDEO=200*1024*1024;
    public function __construct(private Store $store,private string $directory,private ?Access $access=null) {}
    /** Effective video limit: the smaller of the CMS limit and the host's PHP upload limits. */
    public static function videoLimit():int {
        $limit=self::MAX_VIDEO;
        foreach(['upload_max_filesize','post_max_size'] as $key){$bytes=self::bytes((string)ini_get($key));if($bytes>0){$limit=min($limit,$bytes);}}
        return $limit;
    }
    private static function bytes(string $value):int {
        $value=trim($value);if($value===''||$value==='0'){return 0;}
        $number=(int)$value;return match(strtolower(substr($value,-1))){'g'=>$number*1024**3,'m'=>$number*1024**2,'k'=>$number*1024,default=>$number};
    }
    public static function megabytes(int $bytes):string {return number_format($bytes/1024/1024,0,',','.').' MB';}
    public function upload(array $file,array $actor,?array $allowed=null):array {
        ($this->access ?? throw new HttpError(403,'Upload benötigt einen berechtigten Zugriff.'))->require($actor,'media');
        $error=$file['error'] ?? UPLOAD_ERR_NO_FILE;
        if(in_array($error,[UPLOAD_ERR_INI_SIZE,UPLOAD_ERR_FORM_SIZE],true)){throw new HttpError(413,'Die Datei ist größer als der Server erlaubt (höchstens '.self::megabytes(self::videoLimit()).').');}
        if($error!==UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'] ?? '')) { throw new HttpError(422,'Datei fehlt oder konnte nicht hochgeladen werden.'); }
        $mime=(new \finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
        $allowed ??= array_keys(self::TYPES);
        $extension=in_array($mime,$allowed,true)?(self::TYPES[$mime] ?? null):null;
        if($extension===null){throw new HttpError(422,in_array('video/mp4',$allowed,true)?'Erlaubt sind JPG, PNG, WebP, PDF sowie Videos als MP4, WebM oder MOV.':'Erlaubt sind JPG, PNG, WebP und PDF.');}
        $video=in_array($mime,self::VIDEO_TYPES,true);$size=filesize($file['tmp_name']);
        if(!$video && $size>self::MAX_FILE){throw new HttpError(422,'Bilder und PDFs dürfen höchstens 10 MB groß sein.');}
        if($video && $size>self::videoLimit()){throw new HttpError(422,'Videos dürfen höchstens '.self::megabytes(self::videoLimit()).' groß sein.');}
        if(str_starts_with($mime,'image/') && !getimagesize($file['tmp_name'])) { throw new HttpError(422,'Ungültiges Bild.'); }
        if(in_array($mime,self::IMAGE_TYPES,true)){self::optimize($file['tmp_name'],$mime);}
        if(!is_dir($this->directory)) { mkdir($this->directory,0700,true); }
        $id=Store::id(); $filename=$id.'.'.$extension;
        if(!move_uploaded_file($file['tmp_name'],$this->directory.'/'.$filename)) { throw new HttpError(500,'Datei konnte nicht gespeichert werden.'); }
        $bytes=filesize($this->directory.'/'.$filename); $name=mb_substr(basename($file['name']),0,190);
        try {$this->store->query('INSERT INTO media (id,name,mime,filename,bytes,actor) VALUES (?,?,?,?,?,?)',[$id,$name,$mime,$filename,$bytes,$actor['id']]);}
        catch(\Throwable $error){unlink($this->directory.'/'.$filename);throw $error;}
        return ['id'=>$id,'url'=>'/media/'.$id,'name'=>$name,'mime'=>$mime];
    }
    public const MAX_EDGE=2400;
    /**
     * Phone photos: apply the EXIF orientation, drop metadata such as GPS and limit the longest edge.
     * Skipped silently when GD is missing or the image would not fit into the PHP memory limit.
     */
    public static function optimize(string $path,string $mime):void {
        if(!function_exists('imagecreatetruecolor')){return;}
        $info=@getimagesize($path);if(!$info){return;}
        [$width,$height]=$info;$orientation=1;
        if($mime==='image/jpeg' && function_exists('exif_read_data')){$exif=@exif_read_data($path);$orientation=(int)($exif['Orientation'] ?? 1);}
        $needsResize=max($width,$height)>self::MAX_EDGE;
        if(!$needsResize && $mime!=='image/jpeg'){return;}
        $memory=self::bytes((string)ini_get('memory_limit'));
        if($memory>0 && $width*$height*10>$memory-memory_get_usage()){return;}
        $source=match($mime){'image/jpeg'=>@imagecreatefromjpeg($path),'image/png'=>@imagecreatefrompng($path),'image/webp'=>function_exists('imagecreatefromwebp')?@imagecreatefromwebp($path):false,default=>false};
        if(!$source){return;}
        $image=$source;
        if($needsResize){
            $scale=self::MAX_EDGE/max($width,$height);$w=max(1,(int)round($width*$scale));$h=max(1,(int)round($height*$scale));
            $image=imagecreatetruecolor($w,$h);
            if($mime!=='image/jpeg'){imagealphablending($image,false);imagesavealpha($image,true);}
            imagecopyresampled($image,$source,0,0,0,0,$w,$h,$width,$height);imagedestroy($source);
        }
        $rotated=match($orientation){3=>imagerotate($image,180,0),6=>imagerotate($image,-90,0),8=>imagerotate($image,90,0),default=>null};
        if($rotated){imagedestroy($image);$image=$rotated;}
        $temp=$path.'.opt';
        $ok=match($mime){'image/jpeg'=>imagejpeg($image,$temp,84),'image/png'=>imagepng($image,$temp,6),'image/webp'=>function_exists('imagewebp') && imagewebp($image,$temp,84),default=>false};
        imagedestroy($image);
        if($ok && is_file($temp) && filesize($temp)>0){
            // Keep the original if re-encoding would not make a small, already clean image smaller.
            if($needsResize || $orientation!==1 || filesize($temp)<filesize($path) || $mime==='image/jpeg'){file_put_contents($path,(string)file_get_contents($temp));}
        }
        if(is_file($temp)){unlink($temp);}
    }
    public function serve(string $id):void {
        $row=$this->store->query('SELECT * FROM media WHERE id=?',[$id])->fetch() ?: throw new HttpError(404,'Datei nicht gefunden.');
        $file=$this->directory.'/'.$row['filename']; if(!is_file($file)) { throw new HttpError(404,'Datei nicht gefunden.'); }
        $size=filesize($file);$start=0;$end=$size-1;
        header('Content-Type: '.$row['mime']); header('X-Content-Type-Options: nosniff');header('Accept-Ranges: bytes');
        header('Content-Disposition: inline; filename="'.preg_replace('/[^a-zA-Z0-9._-]/','_',$row['name']).'"');
        header('Cache-Control: public, max-age=31536000, immutable');
        $range=(string)($_SERVER['HTTP_RANGE'] ?? '');
        if($range!==''){
            if(!preg_match('/^bytes=(\d*)-(\d*)$/D',$range,$m) || ($m[1]==='' && $m[2]==='')){$this->unsatisfiable($size);}
            if($m[1]===''){$start=max(0,$size-(int)$m[2]);}
            else{$start=(int)$m[1];if($m[2]!==''){$end=min((int)$m[2],$size-1);}}
            if($start>$end || $start>=$size){$this->unsatisfiable($size);}
            http_response_code(206);header('Content-Range: bytes '.$start.'-'.$end.'/'.$size);
        }
        header('Content-Length: '.($end-$start+1)); Stream::file($file,$start,$end-$start+1);
    }
    private function unsatisfiable(int $size):never {
        http_response_code(416);header('Content-Range: bytes */'.$size);header('Content-Length: 0');exit;
    }
}
