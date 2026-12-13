// Errores con los códigos de S3, para que el SDK de AWS (y mc) los entiendan igual que con MinIO.

export class S3Error extends Error {
    constructor(
        public readonly code: string,
        public readonly status: number,
        message: string
    ) {
        super(message);
    }
}

export const errors = {
    accessDenied: (message = 'Access Denied.') => new S3Error('AccessDenied', 403, message),
    invalidAccessKeyId: () => new S3Error('InvalidAccessKeyId', 403, 'The Access Key Id you provided does not exist in our records.'),
    signatureDoesNotMatch: () => new S3Error('SignatureDoesNotMatch', 403, 'The request signature we calculated does not match the signature you provided. Check your key and signing method.'),
    requestTimeTooSkewed: () => new S3Error('RequestTimeTooSkewed', 403, 'The difference between the request time and the server time is too large.'),
    expiredPresign: () => new S3Error('AccessDenied', 403, 'Request has expired'),
    authorizationMalformed: (message: string) => new S3Error('AuthorizationHeaderMalformed', 400, message),
    authorizationQueryMalformed: (message: string) => new S3Error('AuthorizationQueryParametersError', 400, message),
    missingSecurityHeader: (header: string) => new S3Error('MissingSecurityHeader', 400, `Your request was missing a required header: ${header}.`),
    contentSha256Mismatch: () => new S3Error('XAmzContentSHA256Mismatch', 400, 'The provided x-amz-content-sha256 header does not match what was computed.'),
    badDigest: () => new S3Error('BadDigest', 400, 'The checksum you specified did not match what we received.'),
    incompleteBody: () => new S3Error('IncompleteBody', 400, 'You did not provide the number of bytes specified by the Content-Length HTTP header.'),
    entityTooLarge: () => new S3Error('EntityTooLarge', 400, 'Your proposed upload exceeds the maximum allowed object size.'),
    missingContentLength: () => new S3Error('MissingContentLength', 411, 'You must provide the Content-Length HTTP header.'),
    invalidBucketName: () => new S3Error('InvalidBucketName', 400, 'The specified bucket is not valid.'),
    invalidObjectName: () => new S3Error('XMinioInvalidObjectName', 400, 'Object name contains unsupported characters.'),
    invalidArgument: (message: string) => new S3Error('InvalidArgument', 400, message),
    invalidRange: () => new S3Error('InvalidRange', 416, 'The requested range is not satisfiable'),
    malformedXml: () => new S3Error('MalformedXML', 400, 'The XML you provided was not well-formed or did not validate against our published schema.'),
    noSuchBucket: () => new S3Error('NoSuchBucket', 404, 'The specified bucket does not exist'),
    noSuchKey: () => new S3Error('NoSuchKey', 404, 'The specified key does not exist.'),
    bucketAlreadyOwnedByYou: () => new S3Error('BucketAlreadyOwnedByYou', 409, 'Your previous request to create the named bucket succeeded and you already own it.'),
    bucketNotEmpty: () => new S3Error('BucketNotEmpty', 409, 'The bucket you tried to delete is not empty'),
    methodNotAllowed: () => new S3Error('MethodNotAllowed', 405, 'The specified method is not allowed against this resource.'),
    notImplemented: () => new S3Error('NotImplemented', 501, 'A header you provided implies functionality that is not implemented'),
    internal: () => new S3Error('InternalError', 500, 'We encountered an internal error, please try again.')
};
