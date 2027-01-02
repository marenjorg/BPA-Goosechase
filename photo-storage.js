const {S3Client,PutObjectCommand,GetObjectCommand,DeleteObjectCommand} = require('@aws-sdk/client-s3')

module.exports = function photoStorage(bucket) {
  const client = new S3Client({region:process.env.SCOUT_PHOTO_REGION || 'us-east-2'})
  const params = key => ({Bucket:bucket,Key:key})
  return {
    put:(key,body,contentType)=>client.send(new PutObjectCommand({...params(key),Body:body,ContentType:contentType})),
    get:async key=>{
      const response = await client.send(new GetObjectCommand(params(key)))
      return response.Body.transformToByteArray()
    },
    remove:key=>client.send(new DeleteObjectCommand(params(key)))
  }
}
