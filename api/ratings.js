import {get,put,BlobPreconditionFailedError} from '@vercel/blob';
import {ratingsHandler} from '../scripts/ratings.mjs';

const path=id=>'ratings/v1/'+id+'.json';
export default ratingsHandler({
  async read(id){
    const file=await get(path(id),{access:'private',useCache:false});
    if(!file)return {votes:{}};
    const votes=await new Response(file.stream).json();
    if(!votes||typeof votes!=='object'||Array.isArray(votes)||Object.values(votes).some(n=>!Number.isInteger(n)||n<1||n>5))throw Error('Invalid scores');
    return {votes,etag:file.blob.etag};
  },
  async write(id,votes,etag){
    try{
      await put(path(id),JSON.stringify(votes),{
        access:'private',addRandomSuffix:false,contentType:'application/json',
        ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})
      });
      return true;
    }catch(error){
      if(error instanceof BlobPreconditionFailedError||(!etag&&/already exists/i.test(error.message)))return false;
      throw error;
    }
  }
});
