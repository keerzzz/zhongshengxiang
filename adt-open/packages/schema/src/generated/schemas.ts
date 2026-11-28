/* AUTO-GENERATED FROM packages/schema/schemas/*.json — DO NOT EDIT MANUALLY */
/* Run `pnpm --filter @adt/schema codegen` to regenerate. */

export const SCHEMA_DOCUMENTS = [
  {
    "file": "agent-mcp.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/agent-mcp.schema.json",
      "title": "ADT MCP Tools Input Schemas",
      "$defs": {
        "searchAssetsInput": {
          "type": "object",
          "properties": {
            "type": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/cardType"
            },
            "age_band": {
              "type": "string",
              "enum": [
                "infant",
                "child",
                "teen",
                "young",
                "middle",
                "elder",
                "na"
              ]
            },
            "gender": {
              "type": "string",
              "enum": [
                "male",
                "female",
                "na"
              ]
            },
            "body_type": {
              "type": "string",
              "enum": [
                "slim",
                "standard",
                "strong",
                "plump",
                "na"
              ]
            },
            "species": {
              "type": "string",
              "enum": [
                "human",
                "animal",
                "anthro",
                "creature",
                "mecha",
                "na"
              ]
            },
            "style": {
              "type": "string"
            },
            "query": {
              "type": "string"
            },
            "tier": {
              "type": "string",
              "enum": [
                "free",
                "pro",
                "pack"
              ]
            },
            "limit": {
              "type": "integer",
              "minimum": 1,
              "maximum": 100,
              "default": 20
            }
          },
          "additionalProperties": false
        },
        "getAssetInput": {
          "type": "object",
          "required": [
            "id_or_code"
          ],
          "properties": {
            "id_or_code": {
              "type": "string",
              "minLength": 1
            }
          },
          "additionalProperties": false
        },
        "preflightCheckInput": {
          "type": "object",
          "required": [
            "recipe_or_stage"
          ],
          "properties": {
            "recipe_or_stage": {
              "type": "object"
            }
          },
          "additionalProperties": false
        },
        "compileStageInput": {
          "type": "object",
          "required": [
            "stage"
          ],
          "properties": {
            "stage": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/stage.schema.json"
            },
            "platforms": {
              "type": "array",
              "items": {
                "type": "string",
                "enum": [
                  "general",
                  "kling",
                  "seedance",
                  "vidu",
                  "wan",
                  "higgsfield"
                ]
              }
            }
          },
          "additionalProperties": false
        },
        "exportBundleInput": {
          "type": "object",
          "required": [
            "target_id",
            "format"
          ],
          "properties": {
            "target_id": {
              "type": "string",
              "minLength": 1
            },
            "format": {
              "type": "string",
              "enum": [
                "charx",
                "comfyui",
                "skill",
                "otio",
                "stage_controls",
                "platform_kling",
                "platform_seedance",
                "platform_vidu"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/body.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/body.schema.json",
      "title": "ADT Body Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "body"
      ],
      "properties": {
        "type": {
          "const": "body"
        },
        "body": {
          "type": "object",
          "required": [
            "generator",
            "rig_standard",
            "meshes"
          ],
          "properties": {
            "generator": {
              "type": "string",
              "enum": [
                "mpfb2",
                "anny",
                "custom"
              ]
            },
            "macro_params": {
              "type": "object"
            },
            "rig_standard": {
              "type": "string",
              "enum": [
                "vrm_humanoid_1.0",
                "ap10k_17",
                "custom"
              ]
            },
            "landmark_map": {
              "type": "object"
            },
            "anatomical_landmarks": {
              "type": "object",
              "properties": {
                "eye_line_ratio": {
                  "type": "number",
                  "minimum": 0.3,
                  "maximum": 0.7
                },
                "posture_preset": {
                  "type": "string"
                }
              }
            },
            "meshes": {
              "type": "object",
              "required": [
                "web_proxy_glb"
              ],
              "properties": {
                "high_glb": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "web_proxy_glb": {
                  "type": "string",
                  "minLength": 1
                },
                "capsule_glb": {
                  "type": [
                    "string",
                    "null"
                  ]
                }
              }
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/camera.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/camera.schema.json",
      "title": "ADT Camera Move Preset Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "camera"
      ],
      "properties": {
        "type": {
          "const": "camera"
        },
        "camera": {
          "type": "object",
          "required": [
            "primitives",
            "speed"
          ],
          "properties": {
            "primitives": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "speed": {
              "type": "string",
              "enum": [
                "slow",
                "medium",
                "fast",
                "static"
              ]
            },
            "trajectory_preset": {
              "type": "object"
            },
            "platform_map_key": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/character.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/character.schema.json",
      "title": "ADT Character Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "character"
      ],
      "properties": {
        "type": {
          "const": "character"
        },
        "character": {
          "type": "object",
          "required": [
            "name",
            "anchors",
            "views"
          ],
          "properties": {
            "name": {
              "type": "string",
              "minLength": 1
            },
            "anchors": {
              "type": "object",
              "required": [
                "lock_phrase_zh",
                "lock_phrase_en"
              ],
              "properties": {
                "lock_phrase_zh": {
                  "type": "string",
                  "minLength": 1
                },
                "lock_phrase_en": {
                  "type": "string",
                  "minLength": 1
                },
                "negative_lock": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "face": {
                  "type": "object"
                },
                "hair": {
                  "type": "object"
                }
              }
            },
            "variables_default": {
              "type": "object",
              "properties": {
                "outfit": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "voice": {
                  "type": [
                    "string",
                    "null"
                  ]
                },
                "body": {
                  "type": [
                    "string",
                    "null"
                  ]
                }
              }
            },
            "views": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "expression_sheet": {
              "type": [
                "string",
                "null"
              ]
            },
            "style_variants": {
              "type": "object"
            },
            "vrm_uri": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/expression.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/expression.schema.json",
      "title": "ADT Expression Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "expression"
      ],
      "properties": {
        "type": {
          "const": "expression"
        },
        "expression": {
          "type": "object",
          "required": [
            "emotion",
            "intensity",
            "prompt"
          ],
          "properties": {
            "emotion": {
              "type": "string"
            },
            "intensity": {
              "type": "integer",
              "minimum": 1,
              "maximum": 3
            },
            "facs_au": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "arkit52": {
              "type": "object"
            },
            "vrm_preset": {
              "type": [
                "string",
                "null"
              ]
            },
            "danbooru_tags": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "prompt": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/bilingualText"
            },
            "grid6_uri": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/motion.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/motion.schema.json",
      "title": "ADT Motion Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        },
        {
          "if": {
            "properties": {
              "subject": {
                "properties": {
                  "age_band": {
                    "enum": [
                      "infant",
                      "child",
                      "teen"
                    ]
                  }
                },
                "required": [
                  "age_band"
                ]
              }
            },
            "required": [
              "subject"
            ]
          },
          "then": {
            "properties": {
              "motion": {
                "properties": {
                  "conflict_flag": {
                    "const": false
                  }
                },
                "required": [
                  "conflict_flag"
                ]
              }
            }
          }
        }
      ],
      "required": [
        "motion"
      ],
      "properties": {
        "type": {
          "const": "motion"
        },
        "motion": {
          "type": "object",
          "required": [
            "category",
            "action_tag",
            "persons",
            "duration_s",
            "fps",
            "frames",
            "rig_standard",
            "conflict_flag"
          ],
          "properties": {
            "category": {
              "type": "string"
            },
            "action_tag": {
              "type": "string"
            },
            "emotion": {
              "type": [
                "string",
                "null"
              ]
            },
            "persons": {
              "type": "integer",
              "minimum": 1
            },
            "duration_s": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "fps": {
              "type": "integer",
              "minimum": 1
            },
            "frames": {
              "type": "integer",
              "minimum": 1
            },
            "loop": {
              "type": "boolean"
            },
            "rig_standard": {
              "type": "string"
            },
            "age_fit": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "conflict_flag": {
              "type": "boolean"
            },
            "retarget_source": {
              "type": [
                "string",
                "null"
              ]
            },
            "tracks": {
              "type": "object"
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/outfit.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/outfit.schema.json",
      "title": "ADT Outfit Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "outfit"
      ],
      "properties": {
        "type": {
          "const": "outfit"
        },
        "outfit": {
          "type": "object",
          "required": [
            "category",
            "prompt",
            "views"
          ],
          "properties": {
            "category": {
              "type": "string"
            },
            "era": {
              "type": [
                "string",
                "null"
              ]
            },
            "gender_fit": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "age_fit": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "structure_tags": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "prompt": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/bilingualText"
            },
            "color_palette": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "views": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "vrm_wearable_glb": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/pose.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/pose.schema.json",
      "title": "ADT Pose Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "pose"
      ],
      "properties": {
        "type": {
          "const": "pose"
        },
        "pose": {
          "type": "object",
          "required": [
            "category",
            "action_tag",
            "persons",
            "views",
            "layers"
          ],
          "properties": {
            "category": {
              "type": "string"
            },
            "action_tag": {
              "type": "string"
            },
            "persons": {
              "type": "integer",
              "minimum": 1,
              "maximum": 4
            },
            "interaction": {
              "type": [
                "string",
                "null"
              ]
            },
            "views": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "layers": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "keypoints_format": {
              "type": [
                "string",
                "null"
              ]
            },
            "keypoints_2d": {
              "type": "object"
            },
            "bone_rotations_vrm": {
              "type": "object"
            },
            "camera_5view": {
              "type": "object"
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/prop.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/prop.schema.json",
      "title": "ADT Prop Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "prop"
      ],
      "properties": {
        "type": {
          "const": "prop"
        },
        "prop": {
          "type": "object",
          "required": [
            "category",
            "hand_held",
            "states"
          ],
          "properties": {
            "category": {
              "type": "string"
            },
            "hand_held": {
              "type": "boolean"
            },
            "default_attach_bone": {
              "type": [
                "string",
                "null"
              ]
            },
            "states": {
              "type": "array",
              "items": {
                "type": "object"
              },
              "minItems": 1
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/scene.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/scene.schema.json",
      "title": "ADT Scene Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "scene"
      ],
      "properties": {
        "type": {
          "const": "scene"
        },
        "scene": {
          "type": "object",
          "required": [
            "genre",
            "indoor",
            "variants"
          ],
          "properties": {
            "genre": {
              "type": "string"
            },
            "era_style": {
              "type": [
                "string",
                "null"
              ]
            },
            "indoor": {
              "type": "boolean"
            },
            "scale_ref": {
              "type": "object"
            },
            "camera_presets": {
              "type": "array",
              "items": {
                "type": "object"
              }
            },
            "variants": {
              "type": "array",
              "items": {
                "type": "object"
              },
              "minItems": 1
            },
            "props_fixed": {
              "type": "array",
              "items": {
                "type": "object"
              }
            },
            "panorama_exr": {
              "type": [
                "string",
                "null"
              ]
            },
            "scene_glb": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/shot.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/shot.schema.json",
      "title": "ADT Shot Grammar Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "shot"
      ],
      "properties": {
        "type": {
          "const": "shot"
        },
        "shot": {
          "type": "object",
          "required": [
            "size",
            "angle",
            "aspect",
            "safe_area"
          ],
          "properties": {
            "size": {
              "type": "string",
              "enum": [
                "ECU",
                "CU",
                "MCU",
                "MS",
                "MWS",
                "FS",
                "LS",
                "ELS"
              ]
            },
            "angle": {
              "type": "string",
              "enum": [
                "eye_level",
                "high",
                "low",
                "overhead",
                "aerial",
                "worm"
              ]
            },
            "aspect": {
              "type": "string",
              "enum": [
                "9:16",
                "16:9"
              ]
            },
            "safe_area": {
              "type": "object",
              "required": [
                "subtitle_bottom",
                "ui_top"
              ],
              "properties": {
                "subtitle_bottom": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 0.4
                },
                "ui_top": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 0.3
                },
                "action_right": {
                  "type": "number",
                  "minimum": 0,
                  "maximum": 0.3
                }
              }
            },
            "role": {
              "type": [
                "string",
                "null"
              ]
            },
            "duration_s": {
              "type": [
                "number",
                "null"
              ]
            },
            "fountain_snippet": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/stage-card.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/stage-card.schema.json",
      "title": "ADT Stage Template Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "stage"
      ],
      "properties": {
        "type": {
          "const": "stage"
        },
        "stage": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/stage.schema.json"
        }
      }
    }
  },
  {
    "file": "cards/style.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/style.schema.json",
      "title": "ADT Style Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "style"
      ],
      "properties": {
        "type": {
          "const": "style"
        },
        "style": {
          "type": "object",
          "required": [
            "key",
            "prompt_template",
            "negative"
          ],
          "properties": {
            "key": {
              "type": "string",
              "minLength": 1
            },
            "prompt_template": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/bilingualText"
            },
            "negative": {
              "type": "string"
            },
            "recommended_models": {
              "type": "array",
              "items": {
                "type": "object"
              }
            },
            "loras": {
              "type": "array",
              "items": {
                "type": "object"
              }
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/transition.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/transition.schema.json",
      "title": "ADT Transition Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        }
      ],
      "required": [
        "transition"
      ],
      "properties": {
        "type": {
          "const": "transition"
        },
        "transition": {
          "type": "object",
          "required": [
            "kind",
            "duration_s"
          ],
          "properties": {
            "kind": {
              "type": "string"
            },
            "duration_s": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "gl_transition_name": {
              "type": [
                "string",
                "null"
              ]
            },
            "ffmpeg_xfade": {
              "type": [
                "string",
                "null"
              ]
            },
            "otio_uri": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "cards/voice.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/cards/voice.schema.json",
      "title": "ADT Voice Card",
      "allOf": [
        {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json"
        },
        {
          "if": {
            "properties": {
              "voice": {
                "properties": {
                  "is_synthetic": {
                    "const": false
                  }
                },
                "required": [
                  "is_synthetic"
                ]
              }
            },
            "required": [
              "voice"
            ]
          },
          "then": {
            "properties": {
              "voice": {
                "properties": {
                  "real_person_consent": {
                    "type": "string",
                    "pattern": "^s3://.+\\.(pdf|png|jpg|jpeg)$"
                  }
                },
                "required": [
                  "real_person_consent"
                ]
              }
            }
          }
        }
      ],
      "required": [
        "voice"
      ],
      "properties": {
        "type": {
          "const": "voice"
        },
        "voice": {
          "type": "object",
          "required": [
            "age_band",
            "gender",
            "is_synthetic"
          ],
          "properties": {
            "age_band": {
              "type": "string"
            },
            "gender": {
              "type": "string",
              "enum": [
                "male",
                "female",
                "na"
              ]
            },
            "timbre_tags": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "emotions": {
              "type": "array",
              "items": {
                "type": "string"
              }
            },
            "is_synthetic": {
              "type": "boolean"
            },
            "real_person_consent": {
              "type": [
                "string",
                "null"
              ]
            },
            "generator_recipe": {
              "type": "object"
            },
            "samples": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "common/envelope.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/common/envelope.schema.json",
      "title": "ADT Universal Asset Card Envelope",
      "type": "object",
      "required": [
        "adt_version",
        "id",
        "short_code",
        "type",
        "tier",
        "title",
        "tags",
        "subject",
        "rating",
        "files",
        "license",
        "provenance",
        "qc"
      ],
      "properties": {
        "adt_version": {
          "type": "string",
          "enum": [
            "0.2"
          ]
        },
        "id": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/canonicalId"
        },
        "short_code": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/shortCode"
        },
        "type": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/cardType"
        },
        "tier": {
          "type": "string",
          "enum": [
            "free",
            "pro",
            "pack"
          ]
        },
        "packs": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "default": []
        },
        "title": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/bilingualText"
        },
        "tags": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "subject": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/subject.schema.json"
        },
        "rating": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/rating.schema.json"
        },
        "files": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "role",
              "format",
              "uri"
            ],
            "properties": {
              "role": {
                "type": "string"
              },
              "view": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "format": {
                "type": "string"
              },
              "uri": {
                "type": "string"
              },
              "preview_uri": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "width": {
                "type": [
                  "integer",
                  "null"
                ]
              },
              "height": {
                "type": [
                  "integer",
                  "null"
                ]
              },
              "bytes": {
                "type": [
                  "integer",
                  "null"
                ]
              },
              "sha256": {
                "type": [
                  "string",
                  "null"
                ]
              }
            },
            "additionalProperties": false
          }
        },
        "license": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/license.schema.json"
        },
        "provenance": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/provenance.schema.json"
        },
        "qc": {
          "type": "object",
          "required": [
            "status"
          ],
          "properties": {
            "status": {
              "type": "string",
              "enum": [
                "pending",
                "pass",
                "rejected"
              ]
            },
            "auto_checks": {
              "type": [
                "object",
                "null"
              ]
            },
            "reject_reason": {
              "type": [
                "string",
                "null"
              ],
              "enum": [
                null,
                "minor_mislabeled_adult",
                "sexual_suggestive",
                "anatomy_error",
                "camera_view_mismatch",
                "finger_count_error",
                "license_unclear"
              ]
            },
            "reviewer": {
              "type": [
                "string",
                "null"
              ]
            },
            "reviewed_at": {
              "type": [
                "string",
                "null"
              ]
            }
          },
          "additionalProperties": false
        },
        "x_ext": {
          "type": "object"
        }
      },
      "allOf": [
        {
          "if": {
            "properties": {
              "subject": {
                "properties": {
                  "age_band": {
                    "enum": [
                      "infant",
                      "child",
                      "teen"
                    ]
                  }
                },
                "required": [
                  "age_band"
                ]
              }
            },
            "required": [
              "subject"
            ]
          },
          "then": {
            "properties": {
              "rating": {
                "properties": {
                  "content_rating": {
                    "const": "general"
                  },
                  "minor_safe": {
                    "const": true
                  },
                  "violence": {
                    "const": "none"
                  }
                },
                "required": [
                  "content_rating",
                  "minor_safe",
                  "violence"
                ]
              },
              "tags": {
                "items": {
                  "not": {
                    "enum": [
                      "sexy",
                      "lingerie",
                      "swimwear_revealing",
                      "slap",
                      "shove",
                      "fight",
                      "bullying",
                      "domineering_ceo",
                      "scheming",
                      "性感",
                      "擦边",
                      "霸凌",
                      "扇耳光",
                      "推搡"
                    ]
                  }
                }
              }
            }
          }
        }
      ]
    }
  },
  {
    "file": "common/identifier.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json",
      "title": "ADT Identifiers",
      "$defs": {
        "cardType": {
          "type": "string",
          "enum": [
            "character",
            "body",
            "outfit",
            "pose",
            "motion",
            "scene",
            "prop",
            "expression",
            "voice",
            "style",
            "shot",
            "camera",
            "transition",
            "stage"
          ]
        },
        "canonicalId": {
          "type": "string",
          "pattern": "^adt:(character|body|outfit|pose|motion|scene|prop|expression|voice|style|shot|camera|transition|stage|recipe|pack):[a-z0-9]+(?:-[a-z0-9]+)*:[1-9][0-9]*$"
        },
        "shortCode": {
          "type": "string",
          "pattern": "^[CBOPMSREVHYKTGGXZ][0-9A-HJKMNP-TV-Z]{6}$"
        },
        "bilingualText": {
          "type": "object",
          "required": [
            "zh",
            "en"
          ],
          "properties": {
            "zh": {
              "type": "string",
              "minLength": 1
            },
            "en": {
              "type": "string",
              "minLength": 1
            }
          },
          "additionalProperties": false
        }
      }
    }
  },
  {
    "file": "common/license.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/common/license.schema.json",
      "title": "ADT License Tracking Object",
      "type": "object",
      "required": [
        "spdx",
        "license_url",
        "source_url",
        "authors",
        "commercial",
        "conditions",
        "redistribute",
        "modification",
        "credit",
        "ai_use",
        "verified_by",
        "verified_at"
      ],
      "properties": {
        "spdx": {
          "type": "string",
          "minLength": 2,
          "not": {
            "anyOf": [
              {
                "pattern": "-[nN][cC]($|[^a-zA-Z])"
              },
              {
                "const": "NOASSERTION"
              },
              {
                "const": "NONE"
              }
            ]
          }
        },
        "license_url": {
          "type": "string",
          "minLength": 1
        },
        "license_snapshot": {
          "type": [
            "string",
            "null"
          ]
        },
        "source_url": {
          "type": "string",
          "minLength": 1
        },
        "authors": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "minItems": 1
        },
        "commercial": {
          "type": "string",
          "enum": [
            "allowed",
            "allowed_with_conditions",
            "image_only",
            "non_commercial"
          ]
        },
        "conditions": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "redistribute": {
          "type": "boolean"
        },
        "modification": {
          "type": "string",
          "enum": [
            "allowed",
            "prohibited"
          ]
        },
        "credit": {
          "type": "string",
          "enum": [
            "required",
            "optional"
          ]
        },
        "credit_text": {
          "type": [
            "string",
            "null"
          ]
        },
        "ai_use": {
          "type": "object",
          "required": [
            "as_reference",
            "train"
          ],
          "properties": {
            "as_reference": {
              "type": "boolean"
            },
            "train": {
              "type": "boolean"
            }
          },
          "additionalProperties": false
        },
        "verified_by": {
          "type": "string",
          "minLength": 1
        },
        "verified_at": {
          "type": "string",
          "minLength": 8
        }
      },
      "allOf": [
        {
          "if": {
            "properties": {
              "spdx": {
                "const": "CC-BY-4.0"
              }
            },
            "required": [
              "spdx"
            ]
          },
          "then": {
            "properties": {
              "credit": {
                "const": "required"
              },
              "credit_text": {
                "type": "string",
                "minLength": 5
              }
            },
            "required": [
              "credit",
              "credit_text"
            ]
          }
        }
      ],
      "additionalProperties": false
    }
  },
  {
    "file": "common/provenance.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/common/provenance.schema.json",
      "title": "ADT Provenance & GB 45438-2025 Labeling",
      "type": "object",
      "required": [
        "origin",
        "ai_generated",
        "content_id",
        "gb45438"
      ],
      "properties": {
        "origin": {
          "type": "string",
          "enum": [
            "self_rendered",
            "ai_generated",
            "third_party",
            "hand_made"
          ]
        },
        "ai_generated": {
          "type": "boolean"
        },
        "generator": {
          "type": [
            "object",
            "null"
          ],
          "properties": {
            "model": {
              "type": "string"
            },
            "version": {
              "type": "string"
            },
            "license": {
              "type": "string"
            },
            "provider": {
              "type": "string"
            },
            "filing_no": {
              "type": [
                "string",
                "null"
              ]
            }
          }
        },
        "ingredients": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "content_id": {
          "type": "string",
          "pattern": "^ADT-[0-9]{8}-[0-9]{6}$"
        },
        "c2pa_manifest": {
          "type": [
            "string",
            "null"
          ]
        },
        "gb45438": {
          "type": "object",
          "required": [
            "label_explicit",
            "producer",
            "content_id"
          ],
          "properties": {
            "label_explicit": {
              "type": "boolean"
            },
            "producer": {
              "type": "string",
              "minLength": 1
            },
            "content_id": {
              "type": "string",
              "minLength": 1
            }
          },
          "additionalProperties": false
        }
      },
      "additionalProperties": false
    }
  },
  {
    "file": "common/rating.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/common/rating.schema.json",
      "title": "ADT Content Safety Rating",
      "type": "object",
      "required": [
        "content_rating",
        "minor_safe",
        "violence"
      ],
      "properties": {
        "content_rating": {
          "type": "string",
          "enum": [
            "general",
            "teen"
          ]
        },
        "minor_safe": {
          "type": "boolean"
        },
        "violence": {
          "type": "string",
          "enum": [
            "none",
            "mild",
            "stylized"
          ]
        }
      },
      "additionalProperties": false
    }
  },
  {
    "file": "common/subject.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/common/subject.schema.json",
      "title": "ADT Subject Dimension Grid",
      "type": "object",
      "required": [
        "species",
        "age_band",
        "gender",
        "body_type",
        "skeleton_family"
      ],
      "properties": {
        "species": {
          "type": "string",
          "enum": [
            "human",
            "animal",
            "anthro",
            "creature",
            "mecha",
            "na"
          ]
        },
        "age_band": {
          "type": "string",
          "enum": [
            "infant",
            "child",
            "teen",
            "young",
            "middle",
            "elder",
            "na"
          ]
        },
        "age_years": {
          "type": [
            "number",
            "null"
          ],
          "minimum": 0,
          "maximum": 120
        },
        "gender": {
          "type": "string",
          "enum": [
            "male",
            "female",
            "na"
          ]
        },
        "body_type": {
          "type": "string",
          "enum": [
            "slim",
            "standard",
            "strong",
            "plump",
            "na"
          ]
        },
        "skeleton_family": {
          "type": "string",
          "enum": [
            "human_adult",
            "human_child",
            "human_infant",
            "quadruped",
            "bird",
            "serpent",
            "mecha",
            "custom",
            "na"
          ]
        },
        "head_to_body": {
          "type": [
            "number",
            "null"
          ],
          "minimum": 1.5,
          "maximum": 10
        },
        "height_m": {
          "type": [
            "number",
            "null"
          ],
          "minimum": 0.1,
          "maximum": 50
        },
        "ethnicity_hint": {
          "type": [
            "string",
            "null"
          ]
        }
      },
      "allOf": [
        {
          "if": {
            "properties": {
              "age_band": {
                "enum": [
                  "infant",
                  "child"
                ]
              }
            },
            "required": [
              "age_band"
            ]
          },
          "then": {
            "properties": {
              "body_type": {
                "not": {
                  "const": "strong"
                }
              }
            }
          }
        }
      ],
      "additionalProperties": false
    }
  },
  {
    "file": "manifest.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/manifest.schema.json",
      "title": "ADT Bundle Manifest (adt-manifest.json)",
      "type": "object",
      "required": [
        "adt_version",
        "bundle_format",
        "produce_id",
        "created_at",
        "ingredients",
        "license_resolved",
        "files"
      ],
      "properties": {
        "adt_version": {
          "type": "string",
          "enum": [
            "0.2"
          ]
        },
        "bundle_format": {
          "type": "string"
        },
        "produce_id": {
          "type": "string",
          "pattern": "^ADT-[0-9]{8}-[0-9]{6}$"
        },
        "created_at": {
          "type": "string"
        },
        "ingredients": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "id",
              "spdx"
            ],
            "properties": {
              "id": {
                "type": "string"
              },
              "sha256": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "spdx": {
                "type": "string"
              }
            }
          }
        },
        "license_resolved": {
          "type": "object"
        },
        "files": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "path",
              "sha256",
              "bytes"
            ],
            "properties": {
              "path": {
                "type": "string"
              },
              "sha256": {
                "type": "string"
              },
              "bytes": {
                "type": "integer",
                "minimum": 0
              },
              "gb45438_verified": {
                "type": "boolean"
              }
            }
          }
        }
      }
    }
  },
  {
    "file": "pack-and-cert.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/pack-and-cert.schema.json",
      "title": "ADT Pack & License Certificate",
      "$defs": {
        "pack": {
          "type": "object",
          "required": [
            "adt_version",
            "type",
            "sku",
            "title",
            "assets",
            "formats",
            "license_tiers_cny"
          ],
          "properties": {
            "adt_version": {
              "type": "string",
              "enum": [
                "0.2"
              ]
            },
            "type": {
              "const": "pack"
            },
            "sku": {
              "type": "string",
              "pattern": "^PK-[A-Z0-9-]+$"
            },
            "title": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/bilingualText"
            },
            "assets": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "formats": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "license_tiers_cny": {
              "type": "object",
              "required": [
                "personal",
                "commercial",
                "enterprise"
              ],
              "properties": {
                "personal": {
                  "type": "number",
                  "minimum": 0
                },
                "commercial": {
                  "type": "number",
                  "minimum": 0
                },
                "enterprise": {
                  "type": "number",
                  "minimum": 0
                }
              }
            },
            "hit_rate_benchmark": {
              "type": "object"
            },
            "license_resolved": {
              "type": "object"
            }
          }
        },
        "certificate": {
          "type": "object",
          "required": [
            "certificate_id",
            "order_id",
            "buyer_uid",
            "buyer_display",
            "tier",
            "sku",
            "assets_merkle_root",
            "asset_ids",
            "issued_at",
            "verify_url",
            "signature"
          ],
          "properties": {
            "certificate_id": {
              "type": "string",
              "pattern": "^LC-[0-9]{8}-[0-9]{6}$"
            },
            "order_id": {
              "type": "string"
            },
            "buyer_uid": {
              "type": "string"
            },
            "buyer_display": {
              "type": "string"
            },
            "tier": {
              "type": "string",
              "enum": [
                "personal",
                "commercial",
                "enterprise"
              ]
            },
            "sku": {
              "type": "string"
            },
            "assets_merkle_root": {
              "type": "string",
              "pattern": "^sha256:[a-f0-9]{64}$"
            },
            "asset_ids": {
              "type": "array",
              "items": {
                "type": "string"
              },
              "minItems": 1
            },
            "issued_at": {
              "type": "string"
            },
            "verify_url": {
              "type": "string"
            },
            "signature": {
              "type": "string",
              "pattern": "^ed25519:.+"
            }
          }
        }
      }
    }
  },
  {
    "file": "recipe.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/recipe.schema.json",
      "title": "ADT Recipe Composition",
      "type": "object",
      "required": [
        "adt_version",
        "type",
        "id",
        "short_code",
        "slots",
        "target"
      ],
      "properties": {
        "adt_version": {
          "type": "string",
          "enum": [
            "0.2"
          ]
        },
        "type": {
          "const": "recipe"
        },
        "id": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/canonicalId"
        },
        "short_code": {
          "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/shortCode"
        },
        "slots": {
          "type": "object",
          "properties": {
            "character": {
              "type": [
                "string",
                "null"
              ]
            },
            "outfit": {
              "type": [
                "string",
                "null"
              ]
            },
            "pose": {
              "anyOf": [
                {
                  "type": "object",
                  "required": [
                    "id"
                  ],
                  "properties": {
                    "id": {
                      "type": "string"
                    },
                    "view": {
                      "type": "string"
                    },
                    "layer": {
                      "type": "string"
                    }
                  }
                },
                {
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "scene": {
              "anyOf": [
                {
                  "type": "object",
                  "required": [
                    "id"
                  ],
                  "properties": {
                    "id": {
                      "type": "string"
                    },
                    "variant": {
                      "type": "string"
                    },
                    "view": {
                      "type": "string"
                    }
                  }
                },
                {
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ]
            },
            "style": {
              "type": [
                "string",
                "null"
              ]
            },
            "camera": {
              "type": [
                "string",
                "null"
              ]
            },
            "motion": {
              "type": [
                "string",
                "null"
              ]
            },
            "stage": {
              "type": [
                "string",
                "null"
              ]
            },
            "extra_refs": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "target": {
          "type": "object",
          "required": [
            "aspect"
          ],
          "properties": {
            "aspect": {
              "type": "string",
              "enum": [
                "9:16",
                "16:9"
              ]
            },
            "platforms": {
              "type": "array",
              "items": {
                "type": "string"
              }
            }
          }
        },
        "prompt_compiled": {
          "type": [
            "object",
            "null"
          ]
        },
        "tier_resolved": {
          "type": [
            "string",
            "null"
          ],
          "enum": [
            "free",
            "pro",
            "pack",
            null
          ]
        },
        "license_resolved": {
          "type": [
            "object",
            "null"
          ]
        },
        "preflight": {
          "type": [
            "object",
            "null"
          ]
        }
      }
    }
  },
  {
    "file": "stage.schema.json",
    "schema": {
      "$schema": "https://json-schema.org/draft/2020-12/schema",
      "$id": "https://adt.zhongshengxiang.cn/schemas/0.2/stage.schema.json",
      "title": "ADT 3D Stage Layout Payload",
      "type": "object",
      "required": [
        "scene",
        "subject_slot",
        "actors",
        "camera",
        "safe_area"
      ],
      "properties": {
        "canvas_node_id": {
          "type": [
            "string",
            "null"
          ]
        },
        "next_shot_ids": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "scene": {
          "type": "object",
          "required": [
            "id",
            "variant"
          ],
          "properties": {
            "id": {
              "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/canonicalId"
            },
            "variant": {
              "type": "string"
            }
          }
        },
        "style": {
          "type": [
            "string",
            "null"
          ]
        },
        "subject_slot": {
          "type": "string",
          "minLength": 1
        },
        "secondary_slots": {
          "type": "array",
          "items": {
            "type": "string"
          }
        },
        "actors": {
          "type": "array",
          "minItems": 1,
          "items": {
            "type": "object",
            "required": [
              "slot",
              "body",
              "transform"
            ],
            "properties": {
              "slot": {
                "type": "string",
                "minLength": 1
              },
              "body": {
                "$ref": "https://adt.zhongshengxiang.cn/schemas/0.2/common/identifier.schema.json#/$defs/canonicalId"
              },
              "character": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "outfit": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "pose": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "motion": {
                "anyOf": [
                  {
                    "type": "object",
                    "required": [
                      "id"
                    ],
                    "properties": {
                      "id": {
                        "type": "string"
                      },
                      "time_offset_s": {
                        "type": "number"
                      }
                    }
                  },
                  {
                    "type": "null"
                  }
                ]
              },
              "expression": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "transform": {
                "type": "object",
                "required": [
                  "pos",
                  "rot_y_deg"
                ],
                "properties": {
                  "pos": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 3,
                    "maxItems": 3
                  },
                  "rot_y_deg": {
                    "type": "number"
                  },
                  "scale": {
                    "type": "number",
                    "exclusiveMinimum": 0
                  }
                }
              }
            }
          }
        },
        "props": {
          "type": "array",
          "items": {
            "type": "object",
            "required": [
              "id",
              "state"
            ],
            "properties": {
              "id": {
                "type": "string"
              },
              "state": {
                "type": "string"
              },
              "attach_to": {
                "type": [
                  "string",
                  "null"
                ]
              },
              "transform_local": {
                "type": [
                  "object",
                  "null"
                ]
              }
            }
          }
        },
        "camera": {
          "type": "object",
          "required": [
            "gate",
            "fps",
            "frames",
            "keyframes"
          ],
          "properties": {
            "gate": {
              "type": "object",
              "required": [
                "sensor_mm",
                "fit"
              ],
              "properties": {
                "sensor_mm": {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 2,
                  "maxItems": 2
                },
                "fit": {
                  "type": "string",
                  "enum": [
                    "vertical_crop_9x16",
                    "horizontal_16x9"
                  ]
                },
                "effective_mm": {
                  "type": "array",
                  "items": {
                    "type": "number"
                  },
                  "minItems": 2,
                  "maxItems": 2
                }
              }
            },
            "fps": {
              "type": "integer",
              "minimum": 1
            },
            "frames": {
              "type": "integer",
              "minimum": 1
            },
            "duration_s": {
              "type": "number",
              "exclusiveMinimum": 0
            },
            "keyframes": {
              "type": "array",
              "minItems": 1,
              "items": {
                "type": "object",
                "required": [
                  "frame",
                  "t_s",
                  "focal_mm",
                  "pos",
                  "look_at",
                  "roll_deg"
                ],
                "properties": {
                  "frame": {
                    "type": "integer",
                    "minimum": 0
                  },
                  "t_s": {
                    "type": "number",
                    "minimum": 0
                  },
                  "focal_mm": {
                    "type": "number",
                    "minimum": 8,
                    "maximum": 300
                  },
                  "pos": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 3,
                    "maxItems": 3
                  },
                  "look_at": {
                    "type": "array",
                    "items": {
                      "type": "number"
                    },
                    "minItems": 3,
                    "maxItems": 3
                  },
                  "roll_deg": {
                    "type": "number"
                  },
                  "easing": {
                    "type": "string"
                  }
                }
              }
            },
            "derived": {
              "type": [
                "object",
                "null"
              ]
            },
            "override": {
              "type": [
                "object",
                "null"
              ],
              "required": [
                "field",
                "value",
                "reason"
              ],
              "properties": {
                "field": {
                  "type": "string"
                },
                "value": {},
                "reason": {
                  "type": "string",
                  "minLength": 1
                }
              }
            }
          }
        },
        "safe_area": {
          "type": "object",
          "required": [
            "subtitle_bottom",
            "ui_top"
          ],
          "properties": {
            "subtitle_bottom": {
              "type": "number"
            },
            "ui_top": {
              "type": "number"
            }
          }
        },
        "prompt_locks": {
          "type": "object"
        }
      }
    }
  }
] as const;
