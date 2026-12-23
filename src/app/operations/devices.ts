import {Capacitor,registerPlugin} from '@capacitor/core';
export const android=Capacitor.getPlatform()==='android';
export const devices=registerPlugin<{
 lock(options:{enable:boolean}):Promise<void>;
 print(options:{image:string}):Promise<void>;
 speech(options:{language:string}):Promise<{text:string}>;
 push():Promise<{token:string}>;
}>('FieldTools');
interface Speech {
 lang:string; start():void;
 onresult:(event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void;
 onerror:()=>void;onend:()=>void;
}
export async function listen(language:string){
 if(android)return (await devices.speech({language})).text;
 const host=window as typeof window & {SpeechRecognition?:new()=>Speech;webkitSpeechRecognition?:new()=>Speech};
 const Recognition=host.SpeechRecognition??host.webkitSpeechRecognition;
 if(!Recognition)throw Error('Use a speech-enabled browser or type your request.');
 return new Promise<string>((resolve,reject)=>{
 const speech=new Recognition();speech.lang=language;
 speech.onresult=e=>resolve(e.results[0][0].transcript);
 speech.onerror=speech.onend=()=>reject(Error('No speech captured. Try again or type your request.'));
 speech.start();
 });
}
