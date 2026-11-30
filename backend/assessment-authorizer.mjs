import { CognitoJwtVerifier } from 'aws-jwt-verify';
const verifier=CognitoJwtVerifier.create({userPoolId:process.env.USER_POOL_ID,clientId:process.env.CLIENT_ID,tokenUse:'access'});
export async function handler(event){
  try{
    const token=event.queryStringParameters?.token||event.queryStringParameters?.access_token||event.multiValueQueryStringParameters?.token?.[0];
    const claims=await verifier.verify(token||'');
    return {principalId:claims.sub,policyDocument:{Version:'2012-10-17',Statement:[{Action:'execute-api:Invoke',Effect:'Allow',Resource:event.methodArn}]},context:{sub:claims.sub,expiresAt:claims.exp}};
  }catch{throw new Error('Unauthorized');}
}
